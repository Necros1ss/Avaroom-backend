const express = require('express');
const router = express.Router();
const upload = require('../middleware/upload.middleware');
const { auth, authorize } = require('../middleware/auth.middleware');
const { authForEkyc } = require('../middleware/auth.middleware');
const { verifyLandlordEkyc } = require('../controllers/id.controller');
const {
  getLandlordAppointments,
  getLandlordAppointmentDetail,
  confirmAppointment,
  rejectAppointment,
  getLandlordProfile,
  updateLandlordProfile,
  getLandlordStats,
} = require('../controllers/landlord.controller');

// eKYC endpoint - allows INACTIVE landlords to submit ID
router.post(
  '/ekyc',
  authForEkyc,
  upload.any(),
  verifyLandlordEkyc
);

// All routes below require authenticated LANDLORD with ACTIVE status
router.use(auth, authorize('LANDLORD'));

// Profile
router.get('/profile', getLandlordProfile);
router.put('/profile', updateLandlordProfile);

// Stats dashboard
router.get('/stats', getLandlordStats);

// Appointments management
router.get('/appointments', getLandlordAppointments);
router.get('/appointments/:id', getLandlordAppointmentDetail);
router.patch('/appointments/:id/confirm', confirmAppointment);
router.patch('/appointments/:id/reject', rejectAppointment);

module.exports = router;