const express = require('express');
const router = express.Router();
const { body, param, query } = require('express-validator');
const { auth, authorize } = require('../middleware/auth.middleware');
const { ekycLimiter } = require('../middleware/rateLimiter');
const upload = require('../middleware/upload.middleware');
const validate = require('../middleware/validate');
const {
  getSavedRooms,
  saveRoom,
  removeSavedRoom,
  checkIsSaved,
  getPreferences,
  updatePreferences,
  updateStudentProfile,
  verifyStudentEkyc,
} = require('../controllers/student.controller');
const {
  getOccupiedSlots,
  checkStudentRoomAppointment,
  createAppointment,
  getMyAppointments,
  getAppointmentDetail,
  cancelAppointment,
  rescheduleAppointment,
} = require('../controllers/appointment.controller');
const { createStudentReview } = require('../controllers/review.controller');
const {
  listActiveRoommatePosts,
  getMyRoommatePostByRoom,
  createRoommatePost,
  updateRoommatePost,
  updateRoommatePostStatus,
} = require('../controllers/roommate.controller');

const roomIdParam = [param('roomId').isInt({ min: 1 }).withMessage('roomId không hợp lệ')];
const idParam = [param('id').isInt({ min: 1 }).withMessage('ID lịch hẹn không hợp lệ')];

const paginationQuery = [
  query('page').optional().isInt({ min: 1 }).withMessage('page phải là số nguyên >= 1'),
  query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('limit phải từ 1 đến 50'),
];

const createAppointmentValidation = [
  body('room_id').isInt({ min: 1 }).withMessage('room_id không hợp lệ'),
  body('appointment_date').isISO8601().withMessage('Định dạng ngày hẹn không hợp lệ (YYYY-MM-DD)'),
  body('start_time').matches(/^\d{1,2}:\d{2}(:\d{2})?$/).withMessage('start_time không hợp lệ (HH:mm)'),
  body('end_time').optional({ nullable: true }).matches(/^\d{1,2}:\d{2}(:\d{2})?$/).withMessage('end_time không hợp lệ (HH:mm)'),
];

const occupiedSlotsValidation = [
  query('roomId').isInt({ min: 1 }).withMessage('roomId không hợp lệ'),
  query('date').isISO8601().withMessage('date không hợp lệ (YYYY-MM-DD)'),
];

const myAppointmentsValidation = [
  ...paginationQuery,
  query('status').optional().isIn(['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'COMPLETED']).withMessage('status không hợp lệ'),
];

const ROOM_TYPES = ['DORMITORY', 'PRIVATE_ROOM', 'SHARED_ROOM', 'MINI_APARTMENT', 'WHOLE_HOUSE'];

const updatePreferencesValidation = [
  body('university_id').optional({ nullable: true }).isInt({ min: 1 }).withMessage('university_id không hợp lệ'),
  body('budget_min').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('budget_min phải >= 0'),
  body('budget_max')
    .optional({ nullable: true })
    .isFloat({ min: 0 })
    .withMessage('budget_max phải >= 0')
    .custom((val, { req }) => {
      if (val !== null && req.body.budget_min !== undefined && req.body.budget_min !== null && Number(val) < Number(req.body.budget_min)) {
        throw new Error('budget_max phải >= budget_min');
      }
      return true;
    }),
  body('preferred_districts').optional().isArray().withMessage('preferred_districts phải là mảng'),
  body('preferred_room_types').optional().isArray().withMessage('preferred_room_types phải là mảng'),
  body('preferred_room_types.*').optional().isIn(ROOM_TYPES).withMessage('preferred_room_types chứa giá trị không hợp lệ'),
  body('desired_amenities').optional().isArray().withMessage('desired_amenities phải là mảng'),
  body('max_distance_km').optional().isFloat({ min: 0.5, max: 50 }).withMessage('max_distance_km phải từ 0.5 đến 50'),
  body('need_roommate').optional().isBoolean().withMessage('need_roommate phải là boolean'),
  body('preferred_roommate_gender').optional().isIn(['ANY', 'MALE', 'FEMALE']).withMessage('preferred_roommate_gender không hợp lệ'),
  body('sleep_schedule').optional({ nullable: true }).isIn(['EARLY', 'NORMAL', 'LATE', 'NIGHT_OWL']).withMessage('sleep_schedule không hợp lệ'),
  body('smoking').optional().isBoolean().withMessage('smoking phải là boolean'),
  body('pets').optional().isBoolean().withMessage('pets phải là boolean'),
  body('habits').optional().isArray().withMessage('habits phải là mảng'),
  body('habits.*').optional().isString().withMessage('Mỗi thói quen phải là chuỗi'),
];

const updateProfileValidation = [
  body('full_name').optional().trim().notEmpty().withMessage('Họ và tên không được để trống'),
  body('phone_number').optional({ nullable: true }).matches(/^(0|\+84)[0-9]{9,10}$/).withMessage('Số điện thoại không hợp lệ'),
  body('avatar_url').optional({ nullable: true }).isURL().withMessage('avatar_url không hợp lệ'),
];

const createReviewValidation = [
  body('room_id').isInt({ min: 1 }).withMessage('room_id không hợp lệ'),
  body('rating').isInt({ min: 1, max: 5 }).withMessage('rating phải từ 1 đến 5'),
  body('comment').optional().isString().isLength({ max: 2000 }).withMessage('comment tối đa 2000 ký tự'),
];

const rescheduleAppointmentValidation = [
  ...idParam,
  body('appointment_date').matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Định dạng ngày hẹn không hợp lệ (YYYY-MM-DD)'),
  body('start_time').matches(/^\d{1,2}:\d{2}(:\d{2})?$/).withMessage('start_time không hợp lệ (HH:mm)'),
  body('end_time').optional({ nullable: true }).matches(/^\d{1,2}:\d{2}(:\d{2})?$/).withMessage('end_time không hợp lệ (HH:mm)'),
];

// Tất cả endpoints đều yêu cầu đăng nhập và có role STUDENT
router.use(auth, authorize('STUDENT'));

// Hồ sơ & Xác thực sinh viên
router.put('/profile', updateProfileValidation, validate, updateStudentProfile);
router.post(
  '/ekyc',
  ekycLimiter,
  upload.ocr.fields([
    { name: 'card', maxCount: 1 },
    { name: 'frontImage', maxCount: 1 },
    { name: 'image', maxCount: 1 },
  ]),
  verifyStudentEkyc
);

const createRoommatePostValidation = [
  body('room_id').isInt({ min: 1 }).withMessage('room_id không hợp lệ'),
  body('price_per_person').isFloat({ gt: 0 }).withMessage('Chi phí mỗi người phải > 0'),
  body('needed_count').optional().isInt({ min: 1, max: 4 }).withMessage('Số bạn cần tìm từ 1 đến 4'),
  body('gender_preference').optional().isIn(['MALE', 'FEMALE', 'ANY']).withMessage('gender_preference không hợp lệ'),
];

const updateRoommateStatusValidation = [
  ...idParam,
  body('status').isIn(['ACTIVE', 'CLOSED']).withMessage('status phải là ACTIVE hoặc CLOSED'),
];

// Đánh giá phòng trọ
router.post('/reviews', createReviewValidation, validate, createStudentReview);

// Tìm bạn ở ghép (Roommate posts)
router.get('/roommate-posts', listActiveRoommatePosts);
router.get('/roommate-posts/by-room/:roomId', roomIdParam, validate, getMyRoommatePostByRoom);
router.post('/roommate-posts', createRoommatePostValidation, validate, createRoommatePost);
router.put('/roommate-posts/:id', idParam, validate, updateRoommatePost);
router.patch('/roommate-posts/:id/status', updateRoommateStatusValidation, validate, updateRoommatePostStatus);

// Quản lý nhu cầu tìm phòng & ở ghép
router.get('/preferences', getPreferences);
router.put('/preferences', updatePreferencesValidation, validate, updatePreferences);

// Quản lý phòng đã lưu
router.get('/saved-rooms', paginationQuery, validate, getSavedRooms);
router.get('/saved-rooms/check/:roomId', roomIdParam, validate, checkIsSaved);
router.post('/saved-rooms/:roomId', roomIdParam, validate, saveRoom);
router.delete('/saved-rooms/:roomId', roomIdParam, validate, removeSavedRoom);

// Đặt lịch xem phòng
router.get('/appointments/check/:roomId', roomIdParam, validate, checkStudentRoomAppointment);
router.get('/appointments/occupied-slots', occupiedSlotsValidation, validate, getOccupiedSlots);
router.post('/appointments', createAppointmentValidation, validate, createAppointment);
router.get('/appointments', myAppointmentsValidation, validate, getMyAppointments);
router.get('/appointments/:id', idParam, validate, getAppointmentDetail);
router.patch('/appointments/:id/cancel', idParam, validate, cancelAppointment);
router.patch('/appointments/:id/reschedule', rescheduleAppointmentValidation, validate, rescheduleAppointment);

module.exports = router;
