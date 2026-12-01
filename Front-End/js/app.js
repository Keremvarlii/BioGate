import { ApiService } from './apiService.js';
import { UIManager } from './uiManager.js';

class App {
    constructor() {
        this.api = new ApiService();
        this.ui = new UIManager();

        this.secretClickCount = 0;
        this.secretClickTimer = null;

        this.currentRecognizedEmail = "keremvarli1@gmail.com";

        this.toggleCameraBtn = document.getElementById('toggleCameraBtn');
        this.cameraContainer = document.getElementById('cameraContainer');
        this.cameraVideo = document.getElementById('cameraVideo');
        this.cameraCanvas = document.getElementById('cameraCanvas');
        this.cameraStatus = document.getElementById('cameraStatus');

        this.mediaStream = null;
        this.scanTimer = null;
        this.timeoutTimer = null;
        this.isRequestInFlight = false;
        this.otpSentForSession = false;

        // Kayıtsız kişi loglaması için oturum takip değişkenleri
        this.lastFaceFrame = null;
        this.lastFrame = null;
        this.detectedFaceInSession = false;

        this.scanTimeoutMs = 5000;

        this.bindEvents();
        this.setupCameraEvents();
        this.setupSecretAdminLogin();
        this.setupSocketListener();
    }

    bindEvents() {
        this.ui.submitBtn.addEventListener('click', () => this.handleVerification());
    }

    setCameraMessage(message, type = 'neutral') {
        if (this.cameraStatus) {
            this.cameraStatus.textContent = message || '';
            this.cameraStatus.className = 'status-message';
            if (type === 'success') {
                this.cameraStatus.classList.add('success');
                this.cameraStatus.style.color = '#059669';
            } else if (type === 'error') {
                this.cameraStatus.classList.add('error');
                this.cameraStatus.style.color = '#dc2626';
            } else {
                this.cameraStatus.style.color = '#374151';
            }
        }

        if (type === 'success') {
            this.ui.showSuccess(message);
        } else if (type === 'error') {
            this.ui.showError(message);
        } else if (this.ui.statusMessage) {
            this.ui.statusMessage.textContent = message || '';
            this.ui.statusMessage.className = 'status-message';
        }
    }

    setupCameraEvents() {
        if (!this.toggleCameraBtn || !this.cameraVideo || !this.cameraCanvas) return;

        this.toggleCameraBtn.addEventListener('click', () => {
            if (this.mediaStream) {
                this.stopCamera("Kamera kapatıldı.", 'neutral');
            } else {
                this.startCamera();
            }
        });

        window.addEventListener('beforeunload', () => this.stopCamera("", 'neutral'));
    }

    async startCamera() {
        this.setCameraMessage('Kamera açıldı, canlılık ve yüz taranıyor...', 'neutral');
        this.otpSentForSession = false;
        this.lastFaceFrame = null;
        this.lastFrame = null;
        this.detectedFaceInSession = false;

        try {
            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                video: { width: 320, height: 240 },
                audio: false
            });

            this.cameraVideo.srcObject = this.mediaStream;
            if (this.cameraContainer) this.cameraContainer.style.display = 'block';
            if (this.toggleCameraBtn) this.toggleCameraBtn.textContent = 'Kamerayı Kapat';

            this.scanTimer = setInterval(() => this.captureAndMatch(), 1500);

            this.timeoutTimer = setTimeout(async () => {
                const evidence = this.lastFaceFrame || this.lastFrame || null;
                const reason = this.detectedFaceInSession ? 'unregistered_face' : 'no_face';
                this.stopCamera("Yüzünüz tanımlanamadı", 'error');
                await this.logUnrecognizedAttempt(evidence, reason);
            }, this.scanTimeoutMs);
        } catch (error) {
            console.error('Kamera açma hatası:', error);
            this.setCameraMessage('Kamera izni verilmedi veya cihaz bulunamadı.', 'error');
        }
    }

    async logUnrecognizedAttempt(evidenceImage, reason) {
        try {
            await fetch('http://127.0.0.1:5001/api/logs/unrecognized', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ evidenceImage, reason })
            });
        } catch (err) {
            console.error('Kayıtsız yüz log gönderim hatası:', err);
        }
    }

    stopCamera(message = "", statusType = 'neutral') {
        if (this.scanTimer) {
            clearInterval(this.scanTimer);
            this.scanTimer = null;
        }
        if (this.timeoutTimer) {
            clearTimeout(this.timeoutTimer);
            this.timeoutTimer = null;
        }
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach((track) => track.stop());
            this.mediaStream = null;
        }
        if (this.cameraVideo) {
            this.cameraVideo.srcObject = null;
        }
        if (this.cameraContainer) {
            this.cameraContainer.style.display = 'none';
        }
        if (this.toggleCameraBtn) {
            this.toggleCameraBtn.textContent = 'Kamerayı Aç ve Yüz Tanı';
        }
        if (message) {
            this.setCameraMessage(message, statusType);
        }
    }

    async sendOtpToEmails(emailList) {
        if (!Array.isArray(emailList) || emailList.length === 0 || this.otpSentForSession) return;
        this.otpSentForSession = true;

        try {
            const response = await fetch('http://127.0.0.1:5001/api/otp/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: emailList[0],
                    emails: emailList
                })
            });
            const result = await response.json();

            if (result.success) {
                const msg = emailList.length > 1
                    ? `Tanımlama başarılı, kod kayıtlı tüm maillerinize (${emailList.join(', ')}) gönderildi`
                    : "Tanımlama başarılı, mail adresinize kod gönderildi";
                this.setCameraMessage(msg, 'success');
            } else {
                this.otpSentForSession = false;
                this.setCameraMessage(result.message || "Kod gönderilemedi.", 'error');
            }
        } catch (error) {
            console.error('OTP gönderme hatası:', error);
            this.otpSentForSession = false;
            this.setCameraMessage("Kod gönderilirken bağlantı hatası oluştu.", 'error');
        }
    }

    async captureAndMatch() {
        if (!this.mediaStream || this.isRequestInFlight) return;
        this.isRequestInFlight = true;

        try {
            const ctx = this.cameraCanvas.getContext('2d');
            ctx.drawImage(this.cameraVideo, 0, 0, this.cameraCanvas.width, this.cameraCanvas.height);
            const dataUrl = this.cameraCanvas.toDataURL('image/jpeg', 0.75);
            this.lastFrame = dataUrl;

            const response = await fetch('http://127.0.0.1:5001/api/camera/match', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image: dataUrl })
            });

            const data = await response.json();

            if (data.matched && data.email) {
                await this.handleFaceMatched(data);
            } else if (data.reason === 'spoof') {
                this.stopCamera(
                    "✗ " + (data.message || "Sahte yüz (fotoğraf/ekran) algılandı! Giriş engellendi."),
                    'error'
                );
            } else if (data.reason === 'suspended') {
                this.stopCamera(data.message || 'Hesabınız askıya alınmış.', 'error');
            } else if (this.mediaStream) {
                // Yüz algılandıysa ancak kayıtlı profillerle eşleşmediyse kanıt karesini sakla
                if (data.reason !== 'no_face') {
                    this.detectedFaceInSession = true;
                    this.lastFaceFrame = dataUrl;
                }
                this.setCameraMessage(
                    data.reason === 'no_face'
                        ? 'Yüz aranıyor, kameraya bakın...'
                        : 'Canlılık ve yüz doğrulanıyor, bekleniyor...',
                    'neutral'
                );
            }
        } catch (error) {
            if (this.mediaStream) {
                this.setCameraMessage('Eşleştirme servisine bağlanılamadı.', 'error');
            }
        } finally {
            this.isRequestInFlight = false;
        }
    }

    async handleFaceMatched(data) {
        if (!data || !data.email) return;

        const targetEmails = Array.isArray(data.emails) && data.emails.length > 0
            ? data.emails
            : [data.email];

        this.currentRecognizedEmail = targetEmails[0];

        const initialMsg = targetEmails.length > 1
            ? `Tanımlama başarılı, kod kayıtlı tüm maillerinize (${targetEmails.join(', ')}) gönderiliyor...`
            : "Tanımlama başarılı, mail adresinize kod gönderiliyor...";

        this.stopCamera(initialMsg, 'success');
        this.ui.resetInputs();
        this.setCameraMessage(initialMsg, 'success');

        await this.sendOtpToEmails(targetEmails);
    }

    setupSocketListener() {
        if (typeof window.io !== 'undefined') {
            const socket = window.socket || window.io('http://127.0.0.1:5001');
            window.socket = socket;

            socket.on('face_recognized_alert', (data) => {
                if (data && data.email) {
                    this.handleFaceMatched(data);
                }
            });
        }
    }

    setupSecretAdminLogin() {
        const logoTrigger = document.getElementById('secret-admin-trigger');

        if (logoTrigger) {
            logoTrigger.addEventListener('click', () => {
                this.secretClickCount++;
                clearTimeout(this.secretClickTimer);

                if (this.secretClickCount >= 5) {
                    window.location.href = 'adminGiris.html';
                }

                this.secretClickTimer = setTimeout(() => {
                    this.secretClickCount = 0;
                }, 1000);
            });
        }
    }

    async handleVerification() {
        const otpValue = this.ui.getOTPValue();

        if (otpValue.length !== 6) {
            this.ui.showError("Lütfen 6 haneli şifreyi eksiksiz giriniz.");
            return;
        }

        this.ui.showLoading();

        try {
            const response = await this.api.verifyOTP(this.currentRecognizedEmail, otpValue);

            if (response.success) {
                this.ui.showSuccess("✓ " + response.message);
            } else {
                this.ui.showError("✗ " + response.message);
            }
        } catch (error) {
            this.ui.showError("Sunucu bağlantı hatası oluştu.");
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new App();
});