const Otp = require('../models/Otp');
const User = require('../models/User');
const Log = require('../models/Log');
const Setting = require('../models/Setting');
const nodemailer = require('nodemailer');

// E-posta gönderici ayarları (Nodemailer)
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
    }
});

// 1. Şifre Üretme ve Gönderme İşlemi (Tekli veya Çoklu E-Posta Destekli)
exports.sendOtp = async (req, res) => {
    try {
        const { email, emails } = req.body;

        const rawList = Array.isArray(emails) && emails.length > 0
            ? emails
            : (email ? [email] : []);

        const uniqueEmails = [...new Set(
            rawList.map(e => String(e).toLowerCase().trim()).filter(Boolean)
        )];

        if (uniqueEmails.length === 0) {
            return res.status(400).json({ success: false, message: 'Lütfen e-posta adresi girin.' });
        }

        const users = await User.find({
            email: { $in: uniqueEmails },
            isActive: true
        });

        if (users.length === 0) {
            return res.status(404).json({ success: false, message: 'Bu e-posta sistemde kayıtlı veya aktif değil.' });
        }

        // Acil durum kontrolü: Sistem kilitliyse şifre bile gönderme
        const settings = await Setting.findOne();
        if (settings && settings.isLockdown) {
            return res.status(403).json({ success: false, message: 'ACİL DURUM: Sistem kilitli. Doğrulama kodları askıya alındı.' });
        }

        const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
        const targetEmails = users.map(u => u.email);

        await Otp.deleteMany({ email: { $in: targetEmails } });

        await Otp.insertMany(
            targetEmails.map(targetEmail => ({
                email: targetEmail,
                otpCode: otpCode
            }))
        );

        const mailOptions = {
            from: `"BioGate Güvenlik Sistemi" <${process.env.EMAIL_USER}>`,
            to: targetEmails.join(', '),
            subject: 'BioGate - Geçiş Doğrulama Kodunuz',
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; color: #333;">
                    <h2 style="color: #111827;">BioGate Geçiş Doğrulaması</h2>
                    <p>Sisteme giriş yapmak için tek kullanımlık şifreniz oluşturulmuştur.</p>
                    <div style="background-color: #f3f4f6; padding: 15px; font-size: 28px; font-weight: bold; letter-spacing: 8px; text-align: center; border-radius: 8px; margin: 20px 0;">
                        ${otpCode}
                    </div>
                    <p style="color: #ef4444; font-size: 14px;">Bu kod <strong>3 dakika</strong> boyunca geçerlidir. Lütfen güvenlik personeliniz dahil kimseyle paylaşmayın.</p>
                </div>
            `
        };

        await transporter.sendMail(mailOptions);

        const successMsg = targetEmails.length > 1
            ? `OTP kodu kayıtlı tüm adreslerinize (${targetEmails.join(', ')}) gönderildi.`
            : 'OTP e-posta adresinize gönderildi.';

        res.status(200).json({ success: true, message: successMsg, sentTo: targetEmails });

    } catch (error) {
        console.error('OTP Gönderme Hatası:', error);
        res.status(500).json({ success: false, message: 'Kod gönderilirken bir hata oluştu.' });
    }
};

// 2. Gelen Şifreyi Doğrulama ve Loglama İşlemi
exports.verifyOtp = async (req, res) => {
    try {
        const { email, otpCode } = req.body;

        if (!email || !otpCode) {
            return res.status(400).json({ success: false, message: 'E-posta ve kod gereklidir.' });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        const settings = await Setting.findOne();

        // Lockdown (Acil Durum) Kontrolü
        if (settings && settings.isLockdown) {
            if (user) {
                await Log.create({
                    userId: user._id,
                    userName: user.fullName,
                    eventType: 'Lockdown İhlali Denemesi',
                    status: 'danger',
                    statusText: 'Sistem Kilitli'
                });
            }
            return res.status(403).json({ success: false, message: 'ACİL DURUM: Sistem kilitli, tüm geçişler durduruldu!' });
        }
        
        const validOtp = await Otp.findOne({ email: email.toLowerCase().trim(), otpCode: otpCode });

        if (!validOtp) {
            if (user) {
                await Log.create({
                    userId: user._id,
                    userName: user.fullName,
                    eventType: 'Hatalı Şifre Denemesi',
                    status: 'warning',
                    statusText: 'Hatalı OTP'
                });
            }
            return res.status(400).json({ success: false, message: 'Hatalı veya süresi dolmuş kod!' });
        }

        // Aynı oturumda birden fazla maile gönderilen tüm kopyaları temizle
        await Otp.deleteMany({ otpCode: otpCode });

        await Log.create({
            userId: user._id,
            userName: user.fullName,
            eventType: 'Yüz + OTP Doğrulama',
            status: 'success',
            statusText: 'Giriş Başarılı'
        });

        res.status(200).json({ success: true, message: 'Doğrulama başarılı, kapı açılıyor.' });

    } catch (error) {
        console.error('OTP Doğrulama Hatası:', error);
        res.status(500).json({ success: false, message: 'Doğrulama sırasında hata oluştu.' });
    }
};