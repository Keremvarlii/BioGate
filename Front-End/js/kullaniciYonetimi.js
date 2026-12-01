const API_BASE = 'http://127.0.0.1:5001';

let pendingFaceDescriptor = null;
let targetExistingUserId = null;
let targetExistingUserName = null;
let enrollStream = null;
let pendingDuplicateDescriptor = null;

document.addEventListener('DOMContentLoaded', () => {
    kullanicilariGetir();

    const addUserForm = document.getElementById('addUserForm');
    if (addUserForm) {
        addUserForm.addEventListener('submit', yeniKullaniciEkle);
    }

    const scanFaceBtn = document.getElementById('scanFaceBtn');
    const closeEnrollCameraBtn = document.getElementById('closeEnrollCameraBtn');
    const captureFaceBtn = document.getElementById('captureFaceBtn');

    if (scanFaceBtn) {
        scanFaceBtn.addEventListener('click', () => {
            targetExistingUserId = null;
            targetExistingUserName = null;
            kamerayiAc('Yeni Kullanıcı İçin Yüz Taraması');
        });
    }

    if (closeEnrollCameraBtn) {
        closeEnrollCameraBtn.addEventListener('click', kamerayiKapat);
    }

    if (captureFaceBtn) {
        captureFaceBtn.addEventListener('click', yuzVektoruYakala);
    }

    // Mükerrer yüz modal butonları
    const cancelDuplicateBtn = document.getElementById('cancelDuplicateBtn');
    const confirmDuplicateBtn = document.getElementById('confirmDuplicateBtn');

    if (cancelDuplicateBtn) {
        cancelDuplicateBtn.addEventListener('click', () => {
            const status = document.getElementById('enrollStatus');
            const badge = document.getElementById('faceScanBadge');

            pendingDuplicateDescriptor = null;
            if (!targetExistingUserId) {
                pendingFaceDescriptor = null;
                if (badge) {
                    badge.textContent = 'Yüz verisi henüz taranmadı';
                    badge.style.color = '#9ca3af';
                }
            }
            if (status) {
                status.textContent = '✗ Kayıt iptal edildi. Farklı bir yüz tarayabilirsiniz.';
                status.style.color = '#ef4444';
            }
            mukerrerModalKapat();
        });
    }

    if (confirmDuplicateBtn) {
        confirmDuplicateBtn.addEventListener('click', async () => {
            const descriptor = pendingDuplicateDescriptor;
            pendingDuplicateDescriptor = null;
            mukerrerModalKapat();

            if (!descriptor) return;

            if (targetExistingUserId) {
                await mevcutKullaniciYuzuKaydet(descriptor);
            } else {
                yeniKullaniciYuzuOnayla(descriptor);
            }
        });
    }

    // Tablodaki Yüz Tanımla / Askıya Al / Sil butonları için güvenli event delegation
    const tbody = document.querySelector('tbody');
    if (tbody) {
        tbody.addEventListener('click', (e) => {
            const btn = e.target.closest('button[data-action]');
            if (!btn) return;

            const action = btn.dataset.action;
            const id = btn.dataset.id;
            const name = btn.dataset.name || '';

            if (action === 'scan-face') {
                targetExistingUserId = id;
                targetExistingUserName = name;
                kamerayiAc(`${name} — Yüz Verisi Güncelleme`);
            } else if (action === 'toggle-status') {
                durumDegistir(id);
            } else if (action === 'delete') {
                kullaniciSil(id);
            }
        });
    }

    window.addEventListener('beforeunload', kamerayiKapat);
});

function mukerrerModalAc(duplicateUser, descriptor) {
    const modal = document.getElementById('duplicateFaceModal');
    const msgEl = document.getElementById('duplicateFaceMessage');

    if (!modal || !msgEl) {
        // Fallback: modal HTML yoksa standart confirm kullan
        const onay = confirm(
            `Bu yüz sistemde zaten "${duplicateUser.fullName}" (${duplicateUser.email}) adına kayıtlı.\n\nYine de kayıt yaptırmak istiyor musunuz?`
        );
        if (onay) {
            if (targetExistingUserId) {
                mevcutKullaniciYuzuKaydet(descriptor);
            } else {
                yeniKullaniciYuzuOnayla(descriptor);
            }
        }
        return;
    }

    pendingDuplicateDescriptor = descriptor;
    msgEl.innerHTML = `
        Taranan yüz sistemde daha önceden 
        <strong style="color: #ffffff;">${escapeHtml(duplicateUser.fullName)}</strong> 
        (<span style="color: #93c5fd;">${escapeHtml(duplicateUser.email)}</span>) 
        hesabıyla eşleşiyor.<br><br>
        Farklı isim veya e-posta adresiyle <strong style="color: #f59e0b;">yine de kayıt yaptırmak istiyor musunuz?</strong>
    `;
    modal.style.display = 'flex';
}

function mukerrerModalKapat() {
    const modal = document.getElementById('duplicateFaceModal');
    if (modal) modal.style.display = 'none';
}

function yeniKullaniciYuzuOnayla(descriptor) {
    const status = document.getElementById('enrollStatus');
    const badge = document.getElementById('faceScanBadge');

    pendingFaceDescriptor = descriptor;
    if (status) {
        status.textContent = '✓ Yüz vektörü alındı! Şimdi "Kullanıcıyı Kaydet" butonuna basın.';
        status.style.color = '#10b981';
    }
    if (badge) {
        badge.textContent = `✓ Yüz vektörü hazır (${pendingFaceDescriptor.length} boyut)`;
        badge.style.color = '#10b981';
    }
    setTimeout(() => kamerayiKapat(), 800);
}

async function mevcutKullaniciYuzuKaydet(descriptor) {
    const status = document.getElementById('enrollStatus');
    const token = localStorage.getItem('adminToken');

    try {
        const saveResp = await fetch(`${API_BASE}/api/users/${targetExistingUserId}/face`, {
            method: 'PUT',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ faceDescriptor: descriptor })
        });
        const saveData = await saveResp.json();

        if (saveResp.ok && saveData.success) {
            if (status) {
                status.textContent = `✓ ${targetExistingUserName} için yüz verisi güncellendi!`;
                status.style.color = '#10b981';
            }
            setTimeout(() => {
                kamerayiKapat();
                targetExistingUserId = null;
                targetExistingUserName = null;
                kullanicilariGetir();
            }, 900);
        } else if (status) {
            status.textContent = '✗ Kayıt hatası: ' + (saveData.message || 'Yetki/sunucu hatası');
            status.style.color = '#ef4444';
        }
    } catch (err) {
        if (status) {
            status.textContent = '✗ Sunucu bağlantı hatası.';
            status.style.color = '#ef4444';
        }
    }
}

async function kamerayiAc(baslik) {
    const box = document.getElementById('enrollCameraBox');
    const video = document.getElementById('enrollVideo');
    const label = document.getElementById('enrollTargetLabel');
    const status = document.getElementById('enrollStatus');

    if (!box || !video) {
        alert('Sayfa bileşenleri (enrollCameraBox / enrollVideo) bulunamadı. kullaniciYonetimi.html dosyasını güncelleyin.');
        return;
    }

    if (label) label.textContent = baslik;
    if (status) {
        status.textContent = 'Kamera açılıyor...';
        status.style.color = '#9ca3af';
    }

    try {
        box.style.display = 'block';
        if (!enrollStream) {
            enrollStream = await navigator.mediaDevices.getUserMedia({
                video: { width: 320, height: 240 },
                audio: false
            });
            video.srcObject = enrollStream;
        }
        await video.play();

        if (status) {
            status.textContent = 'Kamera hazır. Yüzünüzü ortalayıp "Fotoğraf Çek ve Yüzü Oku" butonuna basın.';
        }
        box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
        console.error('Kamera hatası:', err);
        kamerayiKapat();
        alert('Kamera açılamadı. Tarayıcı kamera iznini veya başka uygulamanın kamerayı kullanıp kullanmadığını kontrol edin.');
    }
}

function kamerayiKapat() {
    const box = document.getElementById('enrollCameraBox');
    const video = document.getElementById('enrollVideo');

    if (enrollStream) {
        enrollStream.getTracks().forEach(track => track.stop());
        enrollStream = null;
    }
    if (video) video.srcObject = null;
    if (box) box.style.display = 'none';
}

async function yuzVektoruYakala() {
    const video = document.getElementById('enrollVideo');
    const canvas = document.getElementById('enrollCanvas');
    const status = document.getElementById('enrollStatus');
    const captureBtn = document.getElementById('captureFaceBtn');

    if (!enrollStream || !video || !canvas) return;

    if (video.readyState < 2 || video.videoWidth === 0) {
        status.textContent = '✗ Kamera görüntüsü henüz hazır değil, 1 saniye bekleyip tekrar basın.';
        status.style.color = '#ef4444';
        return;
    }

    captureBtn.disabled = true;
    captureBtn.textContent = 'İşleniyor...';
    status.textContent = '⏳ Yüz analiz ediliyor, lütfen bekleyin...';
    status.style.color = '#f59e0b';

    try {
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageDataUrl = canvas.toDataURL('image/jpeg', 0.85);

        const response = await fetch(`${API_BASE}/api/camera/extract`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: imageDataUrl })
        });

        if (!response.ok && response.status === 404) {
            throw new Error('Backend üzerinde /api/camera/extract rotası bulunamadı (server.js güncelleyin).');
        }

        const data = await response.json();

        if (!data.success || !data.faceDescriptor) {
            status.textContent = '✗ ' + (data.message || 'Yüz algılanamadı, tekrar deneyin.');
            status.style.color = '#ef4444';
            return;
        }

        // Eğer yüz başka bir kullanıcıyla eşleşiyorsa onay modalını aç
        // (Mevcut kullanıcının kendi yüzünü güncellemesi hariç)
        if (
            data.duplicateUser &&
            (!targetExistingUserId || String(data.duplicateUser.id) !== String(targetExistingUserId))
        ) {
            status.textContent = '⚠ Bu yüz sistemde başka bir kullanıcıya kayıtlı, onay bekleniyor...';
            status.style.color = '#f59e0b';
            mukerrerModalAc(data.duplicateUser, data.faceDescriptor);
            return;
        }

        if (targetExistingUserId) {
            await mevcutKullaniciYuzuKaydet(data.faceDescriptor);
            return;
        }

        yeniKullaniciYuzuOnayla(data.faceDescriptor);
    } catch (error) {
        console.error('Yüz tarama hatası:', error);
        status.textContent = '✗ ' + (error.message || 'Sunucu veya Python servisine ulaşılamadı.');
        status.style.color = '#ef4444';
    } finally {
        captureBtn.disabled = false;
        captureBtn.textContent = 'Fotoğraf Çek ve Yüzü Oku';
    }
}

// --- 1. KULLANICILARI LİSTELEME (GET) ---
async function kullanicilariGetir() {
    const tbody = document.querySelector('tbody');
    const token = localStorage.getItem('adminToken');

    if (!token || !tbody) return;

    tbody.innerHTML = '<tr><td colspan="7" style="text-align: center;">Kullanıcılar yükleniyor...</td></tr>';

    try {
        const response = await fetch(`${API_BASE}/api/users`, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            }
        });

        const data = await response.json();

        if (data.success) {
            tabloyuDoldur(data.data);
        } else {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #ef4444;">${data.message}</td></tr>`;
        }
    } catch (error) {
        console.error('Bağlantı hatası:', error);
        tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: #ef4444;">Sunucuya ulaşılamadı. Node.js açık mı?</td></tr>';
    }
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function tabloyuDoldur(kullanicilar) {
    const tbody = document.querySelector('tbody');
    tbody.innerHTML = '';

    if (kullanicilar.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: #9ca3af;">Henüz kayıtlı personel yok.</td></tr>';
        return;
    }

    kullanicilar.forEach((user, index) => {
        const roleText = user.role === 'admin' ? 'Sistem Yöneticisi' : 'Standart Geçiş';
        const hasFace = Array.isArray(user.faceDescriptor) && user.faceDescriptor.length > 0;
        const faceBadge = hasFace
            ? '<span class="badge badge-success">Kayıtlı</span>'
            : '<span class="badge badge-warning">Tanımlanmamış</span>';
        const statusBadge = user.isActive
            ? '<span class="badge badge-success">Aktif</span>'
            : '<span class="badge badge-danger">Askıda</span>';

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>#${String(index + 1).padStart(3, '0')}</td>
            <td>${escapeHtml(user.fullName)}</td>
            <td>${escapeHtml(user.email)}</td>
            <td>${roleText}</td>
            <td>${faceBadge}</td>
            <td>${statusBadge}</td>
            <td>
                <button type="button" class="action-btn" style="color: #3b82f6;" data-action="scan-face" data-id="${user._id}" data-name="${escapeHtml(user.fullName)}">Yüz Tanımla</button>
                <button type="button" class="action-btn text-warning" data-action="toggle-status" data-id="${user._id}">${user.isActive ? 'Askıya Al' : 'Aktifleştir'}</button>
                <button type="button" class="action-btn text-danger" data-action="delete" data-id="${user._id}">Sil</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

// --- 2. YENİ KULLANICI EKLEME (POST + Yüz Vektörü Varsa PUT) ---
async function yeniKullaniciEkle(e) {
    e.preventDefault();

    const fullNameInput = document.getElementById('fullName');
    const emailInput = document.getElementById('email');
    const roleSelect = document.getElementById('role');
    const badge = document.getElementById('faceScanBadge');
    const submitBtn = e.target.querySelector('button[type="submit"]');

    const fullName = fullNameInput.value.trim();
    const email = emailInput.value.trim();
    const roleValue = roleSelect.value === 'Sistem Yöneticisi (Admin)' ? 'admin' : 'standard';

    const token = localStorage.getItem('adminToken');
    if (!token) return alert('Oturum bulunamadı!');

    const originalBtnText = submitBtn.textContent;
    submitBtn.textContent = 'Kaydediliyor...';
    submitBtn.disabled = true;

    try {
        const response = await fetch(`${API_BASE}/api/users`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ fullName, email, role: roleValue })
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            alert('Hata: ' + (data.message || 'Kullanıcı oluşturulamadı.'));
            return;
        }

        if (pendingFaceDescriptor && data.data && data.data._id) {
            const faceResp = await fetch(`${API_BASE}/api/users/${data.data._id}/face`, {
                method: 'PUT',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ faceDescriptor: pendingFaceDescriptor })
            });
            const faceData = await faceResp.json();
            if (!faceResp.ok || !faceData.success) {
                alert('Kullanıcı eklendi ancak yüz verisi kaydedilemedi: ' + (faceData.message || 'Bilinmeyen hata'));
            }
        }

        pendingFaceDescriptor = null;
        if (badge) {
            badge.textContent = 'Yüz verisi henüz taranmadı';
            badge.style.color = '#9ca3af';
        }
        e.target.reset();
        kullanicilariGetir();
    } catch (error) {
        console.error('Kayıt işlemi başarısız:', error);
        alert('Sunucu ile iletişim kurulamadı.');
    } finally {
        submitBtn.textContent = originalBtnText;
        submitBtn.disabled = false;
    }
}

// --- 3. KULLANICIYI ASKIYA AL / AKTİFLEŞTİR (PUT) ---
async function durumDegistir(id) {
    const token = localStorage.getItem('adminToken');
    if (!token) return;

    try {
        const response = await fetch(`${API_BASE}/api/users/${id}/toggle-status`, {
            method: 'PUT',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        const data = await response.json();

        if (data.success) {
            kullanicilariGetir();
        } else {
            alert('İşlem başarısız: ' + data.message);
        }
    } catch (error) {
        console.error('Durum değiştirme hatası:', error);
        alert('Sunucuyla iletişim kurulamadı.');
    }
}

// --- 4. KULLANICIYI SİL (DELETE) ---
async function kullaniciSil(id) {
    const onay = confirm('Bu yetkiliyi sistemden kalıcı olarak silmek istediğinize emin misiniz?');
    if (!onay) return;

    const token = localStorage.getItem('adminToken');
    if (!token) return;

    try {
        const response = await fetch(`${API_BASE}/api/users/${id}`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        const data = await response.json();

        if (data.success) {
            kullanicilariGetir();
        } else {
            alert('Silme işlemi başarısız: ' + data.message);
        }
    } catch (error) {
        console.error('Silme hatası:', error);
        alert('Sunucuyla iletişim kurulamadı.');
    }
}