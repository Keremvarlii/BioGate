const express = require('express');
const router = express.Router();
const logController = require('../controllers/logController');
const authMiddleware = require('../middleware/authMiddleware');

// GET /api/logs -> authMiddleware'den geçerse logController.getLogs çalışır
router.get('/', authMiddleware, logController.getLogs);

// DELETE /api/logs/:id -> Sadece admin yetkisiyle log siler
router.delete('/:id', authMiddleware, logController.deleteLog);

module.exports = router;