const dns = require('dns');
dns.setServers(['1.1.1.1', '8.8.8.8']);

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();

const http = require('http');
const { Server } = require('socket.io');
const Log = require('./models/Log');

const app = express();
const PORT = process.env.PORT || 5001;

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST", "PUT", "DELETE"]
    }
});

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Veritabanı Bağlantısı (MongoDB Atlas)
mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log('MongoDB bağlantısı başarılı!'))
    .catch((err) => console.error('MongoDB bağlantı hatası:', err));

// Rota Tanımları
const authRoutes = require('./routes/authRoutes');
const logRoutes = require('./routes/logRoutes');
const otpRoutes = require('./routes/otpRoutes');
const settingRoutes = require('./routes/settingRoutes');
const userRoutes = require('./routes/userRoutes');

// API Rotaları
app.use('/api/auth', authRoutes);
app.use('/api/logs', logRoutes);
app.use('/api/otp', otpRoutes);
app.use('/api/settings', settingRoutes);
app.use('/api/users', userRoutes);

// Sahte Yüz (Spoofing) İhlali Loglama Ucu (Python servisi çağırır)
app.post('/api/logs/spoof', async (req, res) => {
    try {
        const { userId, userName, evidenceImage } = req.body || {};

        const newLog = await Log.create({
            userId: userId || undefined,
            userName: userName || 'Bilinmeyen Kişi (Sahte Yüz)',
            eventType: 'Sahte Yüz / Fotoğraf Saldırısı',
            status: 'danger',
            statusText: 'Sahte Yüz (Spoofing)',
            evidenceImage: evidenceImage || null
        });

        io.emit('new_log_created', newLog);
        return res.status(201).json({ success: true, data: newLog });
    } catch (err) {
        console.error('Spoof log kayıt hatası:', err);
        return res.status(500).json({ success: false, message: 'Spoof logu kaydedilemedi.' });
    }
});

// Kayıtsız / Tanınmayan Kişi Giriş Denemesi Loglama Ucu
app.post('/api/logs/unrecognized', async (req, res) => {
    try {
        const { evidenceImage, reason } = req.body || {};

        const eventType = reason === 'no_face'
            ? 'Tanımsız Kamera Denemesi (Yüz Algılanamadı)'
            : 'Kayıtsız Yüz Giriş Denemesi';

        const newLog = await Log.create({
            userId: null,
            userName: 'Bilinmeyen Kişi (Kayıtsız)',
            eventType: eventType,
            status: 'warning',
            statusText: 'Kayıtsız Yüz',
            evidenceImage: evidenceImage || null
        });

        io.emit('new_log_created', newLog);
        return res.status(201).json({ success: true, data: newLog });
    } catch (err) {
        console.error('Kayıtsız yüz log kayıt hatası:', err);
        return res.status(500).json({ success: false, message: 'Kayıtsız yüz logu kaydedilemedi.' });
    }
});

// Ana sayfa kamerasından gelen kareyi Python eşleştirme servisine (5002) iletir
app.post('/api/camera/match', async (req, res) => {
    try {
        const response = await fetch('http://127.0.0.1:5002/match', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: req.body?.image })
        });
        const data = await response.json();
        return res.status(response.status).json(data);
    } catch (err) {
        return res.status(503).json({
            matched: false,
            error: 'Python eşleştirme servisine (5002) ulaşılamadı.'
        });
    }
});

// Admin panelinden yeni yüz kaydı için kareyi Python /extract servisine iletir
app.post('/api/camera/extract', async (req, res) => {
    try {
        const response = await fetch('http://127.0.0.1:5002/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: req.body?.image })
        });
        const data = await response.json();
        return res.status(response.status).json(data);
    } catch (err) {
        return res.status(503).json({
            success: false,
            message: 'Python yüz tanıma servisine (5002) ulaşılamadı.'
        });
    }
});

// Test Endpoint
app.get('/', (req, res) => {
    res.send('BioGate API Sunucusu Çalışıyor...');
});

// Socket.io Bağlantı Dinleyicisi
io.on('connection', (socket) => {
    console.log('⚡ Yeni bir cihaz bağlandı:', socket.id);

    socket.on('python_face_detected', (data) => {
        console.log('📷 Python\'dan yüz tanıma sinyali geldi:', data);
        io.emit('face_recognized_alert', data);
    });

    socket.on('disconnect', () => {
        console.log('❌ Cihaz ayrıldı:', socket.id);
    });
});

server.listen(PORT, () => {
    console.log(`Sunucu ${PORT} portunda çalışıyor...`);
});