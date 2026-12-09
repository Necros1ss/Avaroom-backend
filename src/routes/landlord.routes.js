const express = require('express');
const router = express.Router();
const { body, param } = require('express-validator');
const upload = require('../middleware/upload.middleware');
const { auth, authorize, authForEkyc } = require('../middleware/auth.middleware');
const { ekycLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate');
const { verifyLandlordEkyc } = require('../controllers/id.controller');
const { rescheduleAppointment } = require('../controllers/appointment.controller');
const {
  getLandlordAppointments,
  getLandlordAppointmentDetail,
  confirmAppointment,
  rejectAppointment,
  completeAppointment,
  getLandlordProfile,
  updateLandlordProfile,
  getPublicLandlordProfile,
  getLandlordStats,
} = require('../controllers/landlord.controller');
const { getLandlordReviews, replyToReview } = require('../controllers/review.controller');

// Public landlord profile (for students)
router.get('/public/:id', getPublicLandlordProfile);

// eKYC endpoint - allows INACTIVE landlords to submit ID
router.post(
  '/ekyc',
  ekycLimiter,
  authForEkyc,
  upload.ocr.fields([
    { name: 'front', maxCount: 1 },
    { name: 'frontImage', maxCount: 1 },
    { name: 'back', maxCount: 1 },
    { name: 'backImage', maxCount: 1 },
  ]),
  verifyLandlordEkyc
);

// All routes below require authenticated LANDLORD with ACTIVE status
router.use(auth, authorize('LANDLORD'));

const updateProfileValidation = [
  body('full_name').optional().trim().notEmpty().withMessage('Họ và tên không được để trống'),
  body('phone_number').optional({ nullable: true }).matches(/^(0|\+84)[0-9]{9,10}$/).withMessage('Số điện thoại không hợp lệ'),
  body('avatar_url').optional({ nullable: true }).isURL().withMessage('avatar_url không hợp lệ'),
];

// Profile
router.get('/profile', getLandlordProfile);
router.put('/profile', updateProfileValidation, validate, updateLandlordProfile);

// Stats dashboard
router.get('/stats', getLandlordStats);

// Reviews management
router.get('/reviews', getLandlordReviews);
router.patch('/reviews/:id/reply', replyToReview);

const rescheduleAppointmentValidation = [
  param('id').isInt({ min: 1 }).withMessage('ID lịch hẹn không hợp lệ'),
  body('appointment_date').matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Định dạng ngày hẹn không hợp lệ (YYYY-MM-DD)'),
  body('start_time').matches(/^\d{1,2}:\d{2}(:\d{2})?$/).withMessage('start_time không hợp lệ (HH:mm)'),
  body('end_time').optional({ nullable: true }).matches(/^\d{1,2}:\d{2}(:\d{2})?$/).withMessage('end_time không hợp lệ (HH:mm)'),
];

// Appointments management
router.get('/appointments', getLandlordAppointments);
router.get('/appointments/:id', getLandlordAppointmentDetail);
router.patch('/appointments/:id/confirm', confirmAppointment);
router.patch('/appointments/:id/reject', rejectAppointment);
router.patch('/appointments/:id/complete', completeAppointment);
router.patch('/appointments/:id/reschedule', rescheduleAppointmentValidation, validate, rescheduleAppointment);

module.exports = router;