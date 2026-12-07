const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth.middleware');
const { createReport, getMyReports } = require('../controllers/report.controller');

router.post('/', auth, createReport);
router.get('/me', auth, getMyReports);

module.exports = router;
