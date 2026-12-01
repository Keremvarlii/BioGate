import base64
import math
import time
import cv2
import numpy as np
import requests
import socketio
from deepface import DeepFace
from flask import Flask, jsonify, request

API_BASE = "http://127.0.0.1:5001"
SOCKET_URL = "http://localhost:5001"
ADMIN_EMAIL = "keremvarli1@gmail.com"
ADMIN_PASS = "admin123"
DEFAULT_THRESHOLD = 0.55
COOLDOWN_SEC = 5.0
SPOOF_LOG_COOLDOWN_SEC = 8.0

app = Flask(__name__)
sio = socketio.Client()
cached_users = []
current_threshold = DEFAULT_THRESHOLD
last_emit_time = 0.0
last_reload_time = 0.0
last_spoof_log_time = 0.0
antispoof_available = True


def cosine_distance(vec_a, vec_b):
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 1.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 1.0
    cosine_sim = max(-1.0, min(1.0, dot / (norm_a * norm_b)))
    return 1.0 - cosine_sim


def kullanicilari_yukle():
    global cached_users, current_threshold, last_reload_time
    login_resp = requests.post(
        f"{API_BASE}/api/auth/admin-login",
        json={"email": ADMIN_EMAIL, "password": ADMIN_PASS},
        timeout=10,
    )
    login_resp.raise_for_status()
    token = login_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    users_resp = requests.get(
        f"{API_BASE}/api/users",
        headers=headers,
        timeout=10,
    )
    users_resp.raise_for_status()
    users = users_resp.json().get("data", [])

    cached_users = [
        u for u in users
        if len(u.get("faceDescriptor") or []) > 0
        and any(abs(x) > 1e-9 for x in u.get("faceDescriptor"))
    ]
    last_reload_time = time.time()
    print(f"✓ {len(cached_users)} adet kayıtlı yüz profili yüklendi:")
    for u in cached_users:
        print(f"   - {u.get('fullName')} <{u.get('email')}> | aktif: {u.get('isActive')} | vektör: {len(u.get('faceDescriptor') or [])}")

    try:
        settings_resp = requests.get(f"{API_BASE}/api/settings", headers=headers, timeout=5)
        if settings_resp.ok:
            s_data = settings_resp.json().get("data") or {}
            pct = s_data.get("faceRecognitionThreshold")
            if isinstance(pct, (int, float)) and 50 <= pct <= 99:
                current_threshold = round(1.0 - (float(pct) / 200.0), 4)
    except Exception:
        current_threshold = DEFAULT_THRESHOLD

    print(f"✓ Aktif kosinüs eşiği (THRESHOLD): {current_threshold}")


def modeli_hazirla():
    global antispoof_available
    dummy = np.zeros((160, 160, 3), dtype=np.uint8)
    try:
        DeepFace.represent(
            img_path=dummy,
            model_name="VGG-Face",
            enforce_detection=False,
            detector_backend="opencv",
        )
        print("✓ VGG-Face modeli belleğe ön-yüklendi.")
    except Exception as e:
        print("• Model ön-yükleme uyarısı:", e)

    try:
        DeepFace.extract_faces(
            img_path=dummy,
            detector_backend="opencv",
            enforce_detection=False,
            anti_spoofing=True,
        )
        antispoof_available = True
        print("✓ Canlılık (Anti-Spoofing) modeli belleğe ön-yüklendi.")
    except Exception as e:
        antispoof_available = False
        print("⚠ Anti-Spoofing modeli yüklenemedi (pip install torch torchvision gerekli):", e)


def canlilik_kontrol_et(frame):
    """
    Yüzün gerçek bir insana mı yoksa ekran/kağıt fotoğrafa mı ait olduğunu kontrol eder.
    Dönüş: (is_real: bool, spoof_score: float)
    """
    if not antispoof_available:
        return True, 1.0

    faces = DeepFace.extract_faces(
        img_path=frame,
        detector_backend="opencv",
        enforce_detection=True,
        anti_spoofing=True,
    )
    if not faces:
        raise ValueError("No face detected")

    first_face = faces[0]
    is_real = bool(first_face.get("is_real", True))
    spoof_score = float(first_face.get("antispoof_score", 1.0))
    return is_real, spoof_score


def spoof_log_gonder(user_id, user_name, image_b64, spoof_score):
    global last_spoof_log_time
    now = time.time()
    if (now - last_spoof_log_time) < SPOOF_LOG_COOLDOWN_SEC:
        return
    last_spoof_log_time = now

    try:
        requests.post(
            f"{API_BASE}/api/logs/spoof",
            json={
                "userId": user_id,
                "userName": user_name,
                "evidenceImage": image_b64,
                "spoofScore": round(spoof_score, 4),
            },
            timeout=5,
        )
        print(f"🚨 Sahte yüz ihlali Node.js loglarına kaydedildi: {user_name}")
    except Exception as e:
        print("✗ Spoof log gönderim hatası:", e)


@app.route("/reload-users", methods=["POST"])
def reload_users():
    try:
        kullanicilari_yukle()
        return jsonify({
            "success": True,
            "count": len(cached_users),
            "threshold": current_threshold,
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


def frame_from_base64(data_url):
    if "," in data_url:
        _, encoded = data_url.split(",", 1)
    else:
        encoded = data_url
    img_bytes = base64.b64decode(encoded)
    np_arr = np.frombuffer(img_bytes, np.uint8)
    return cv2.imdecode(np_arr, cv2.IMREAD_COLOR)


@app.route("/extract", methods=["POST"])
def extract_face():
    try:
        kullanicilari_yukle()
    except Exception:
        pass

    body = request.get_json(silent=True) or {}
    image_b64 = body.get("image")
    if not image_b64:
        return jsonify({"success": False, "message": "Görüntü verisi eksik."}), 400

    frame = frame_from_base64(image_b64)
    if frame is None:
        return jsonify({"success": False, "message": "Görüntü çözümlenemedi."}), 400

    try:
        is_real, spoof_score = canlilik_kontrol_et(frame)
        if not is_real:
            print(f"🚨 Kayıt sırasında sahte yüz reddedildi (skor: {spoof_score:.4f})")
            return jsonify({
                "success": False,
                "message": "Sahte yüz / fotoğraf algılandı! Kayıt için kameraya canlı olarak bakın."
            }), 400

        reps = DeepFace.represent(
            img_path=frame,
            model_name="VGG-Face",
            enforce_detection=True,
            detector_backend="opencv",
        )
        descriptor = reps[0]["embedding"]
        if not descriptor or not any(abs(x) > 1e-9 for x in descriptor):
            return jsonify({"success": False, "message": "Geçersiz yüz vektörü üretildi, tekrar deneyin."}), 400

        best_user = None
        best_dist = 999.0
        for u in cached_users:
            dist = cosine_distance(descriptor, u["faceDescriptor"])
            if dist < best_dist:
                best_dist = dist
                best_user = u

        duplicate_user = None
        if best_user and best_dist <= current_threshold:
            duplicate_user = {
                "id": str(best_user.get("_id", "")),
                "fullName": best_user.get("fullName"),
                "email": best_user.get("email"),
                "distance": round(best_dist, 4),
            }
            print(f"⚠ Mükerrer yüz uyarısı: {best_user.get('fullName')} ({best_user.get('email')}) | mesafe: {best_dist:.4f}")
        else:
            print(f"✓ Yeni yüz vektörü çıkarıldı (boyut: {len(descriptor)})")

        return jsonify({
            "success": True,
            "faceDescriptor": descriptor,
            "duplicateUser": duplicate_user,
            "message": "Yüz vektörü başarıyla çıkarıldı."
        })
    except ValueError:
        return jsonify({"success": False, "message": "Kamerada net yüz algılanamadı. Işığa dönüp tekrar deneyin."}), 400
    except Exception as e:
        print("✗ Yüz çıkarma hatası:", e)
        return jsonify({"success": False, "message": "Yüz işlenirken hata oluştu: " + str(e)}), 500


@app.route("/match", methods=["POST"])
def match_face():
    global last_emit_time

    if not cached_users or (time.time() - last_reload_time) > 8.0:
        try:
            kullanicilari_yukle()
        except Exception as e:
            if not cached_users:
                return jsonify({"matched": False, "error": str(e)}), 500

    body = request.get_json(silent=True) or {}
    image_b64 = body.get("image")
    if not image_b64:
        return jsonify({"matched": False, "error": "Görüntü verisi eksik."}), 400

    frame = frame_from_base64(image_b64)
    if frame is None:
        return jsonify({"matched": False, "error": "Görüntü çözümlenemedi."}), 400

    try:
        # 1. Adım: Canlılık (Anti-Spoofing) Testi
        is_real, spoof_score = canlilik_kontrol_et(frame)

        # 2. Adım: Yüz Vektörü Çıkarma ve Eşleştirme
        reps = DeepFace.represent(
            img_path=frame,
            model_name="VGG-Face",
            enforce_detection=True,
            detector_backend="opencv",
        )
        live_vec = reps[0]["embedding"]

        matches = []
        best_user = None
        best_dist = 999.0

        for u in cached_users:
            dist = cosine_distance(live_vec, u["faceDescriptor"])
            if dist < best_dist:
                best_dist = dist
                best_user = u
            if dist <= current_threshold:
                matches.append((dist, u))

        matches.sort(key=lambda item: item[0])

        # Sahte yüz / fotoğraf tespit edildiyse girişi engelle ve kanıtla logla
        if not is_real:
            hedef_ad = (
                f"{best_user.get('fullName')} (Sahte Yüz Denemesi)"
                if (best_user and best_dist <= current_threshold)
                else "Bilinmeyen Kişi (Sahte Yüz)"
            )
            hedef_id = best_user.get("_id") if (best_user and best_dist <= current_threshold) else None
            print(f"🚨 SAHTE YÜZ ALGILANDI! Hedef: {hedef_ad} | canlılık skoru: {spoof_score:.4f}")

            spoof_log_gonder(hedef_id, hedef_ad, image_b64, spoof_score)

            return jsonify({
                "matched": False,
                "reason": "spoof",
                "spoofScore": round(spoof_score, 4),
                "message": "Sahte yüz (fotoğraf/ekran) algılandı! Giriş engellendi ve kanıt görüntüsü kaydedildi."
            })

        aday_ad = best_user.get("fullName") if best_user else "Yok"
        aday_mail = best_user.get("email") if best_user else "-"
        print(f"• En yakın aday: {aday_ad} ({aday_mail}) | mesafe: {best_dist:.4f} | canlılık: {spoof_score:.2f}")

        if matches:
            active_matches = [u for _, u in matches if u.get("isActive", True)]

            if not active_matches:
                print(f"⚠ Askıya alınmış kullanıcı engellendi: {matches[0][1]['fullName']}")
                return jsonify({
                    "matched": False,
                    "reason": "suspended",
                    "message": "Hesabınız askıya alınmış, geçiş izniniz yok."
                })

            primary_user = active_matches[0]
            matched_emails = list(dict.fromkeys(u["email"] for u in active_matches if u.get("email")))

            now = time.time()
            payload = {
                "email": primary_user["email"],
                "emails": matched_emails,
                "fullName": primary_user["fullName"],
                "distance": round(matches[0][0], 4),
            }
            if sio.connected and (now - last_emit_time) >= COOLDOWN_SEC:
                sio.emit("python_face_detected", payload)
                last_emit_time = now

            print(f"✓ EŞLEŞTİ (CANLI): {primary_user['fullName']} -> {matched_emails} | mesafe: {matches[0][0]:.4f}")
            return jsonify({
                "matched": True,
                "email": primary_user["email"],
                "emails": matched_emails,
                "fullName": primary_user["fullName"],
                "distance": round(matches[0][0], 4),
            })

        return jsonify({
            "matched": False,
            "distance": round(best_dist, 4) if best_user else None,
            "threshold": current_threshold,
        })
    except ValueError:
        print("• Yüz algılanamadı (no_face)")
        return jsonify({"matched": False, "reason": "no_face"})
    except Exception as e:
        print("✗ Eşleştirme hatası:", e)
        return jsonify({"matched": False, "error": str(e)}), 500


if __name__ == "__main__":
    kullanicilari_yukle()
    modeli_hazirla()
    try:
        sio.connect(SOCKET_URL)
        print("✓ Socket.io sunucusuna bağlandı.")
    except Exception as e:
        print("• Socket.io ilk bağlantı uyarısı:", e)
    app.run(host="127.0.0.1", port=5002, debug=False)