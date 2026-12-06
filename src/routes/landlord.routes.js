const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const upload = require('../middleware/upload.middleware');
const { auth, authorize, authForEkyc } = require('../middleware/auth.middleware');
const { ekycLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate');
const { verifyLandlordEkyc } = require('../controllers/id.controller');
const {
  getLandlordAppointments,
  getLandlordAppointmentDetail,
  confirmAppointment,
  rejectAppointment,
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

// Appointments management
router.get('/appointments', getLandlordAppointments);
router.get('/appointments/:id', getLandlordAppointmentDetail);
router.patch('/appointments/:id/confirm', confirmAppointment);
router.patch('/appointments/:id/reject', rejectAppointment);

module.exports = router;