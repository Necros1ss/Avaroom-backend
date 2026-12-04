const express = require('express');
const router = express.Router();
const { body, param, query } = require('express-validator');
const { auth, authorize } = require('../middleware/auth.middleware');
const validate = require('../middleware/validate');
const {
  getSavedRooms,
  saveRoom,
  removeSavedRoom,
  checkIsSaved,
  getPreferences,
  updatePreferences,
} = require('../controllers/student.controller');
const {
  getOccupiedSlots,
  checkStudentRoomAppointment,
  createAppointment,
  getMyAppointments,
  getAppointmentDetail,
  cancelAppointment,
} = require('../controllers/appointment.controller');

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
  body('sleep_schedule').optional({ nullable: true }).isIn(['EARLY', 'NORMAL', 'NIGHT_OWL']).withMessage('sleep_schedule không hợp lệ'),
  body('smoking').optional().isBoolean().withMessage('smoking phải là boolean'),
  body('pets').optional().isBoolean().withMessage('pets phải là boolean'),
];

// Tất cả endpoints đều yêu cầu đăng nhập và có role STUDENT
router.use(auth, authorize('STUDENT'));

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

module.exports = router;
