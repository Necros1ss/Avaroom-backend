const express = require('express');
const router = express.Router();
const { body, param, query } = require('express-validator');
const { auth, optionalAuth, authorize } = require('../middleware/auth.middleware');
const upload = require('../middleware/upload.middleware');
const validate = require('../middleware/validate');
const {
  getRooms,
  getRoomsOnMap,
  getRoomById,
  compareRooms,
  uploadRoomImages,
  createRoom,
  updateRoom,
  deleteRoom,
  getMyRooms,
} = require('../controllers/room.controller');
const { getRoomReviews } = require('../controllers/review.controller');

const ROOM_TYPES = ['DORMITORY', 'PRIVATE_ROOM', 'SHARED_ROOM', 'MINI_APARTMENT', 'WHOLE_HOUSE'];
const ROOM_STATUSES = ['AVAILABLE', 'RENTED', 'HIDDEN'];

const idParamValidation = [
  param('id').isInt({ min: 1 }).withMessage('ID phòng không hợp lệ'),
];

const roomGeoAndAmenityValidation = [
  query('lat').optional().isFloat({ min: -90, max: 90 }).withMessage('lat không hợp lệ'),
  query('lng').optional().isFloat({ min: -180, max: 180 }).withMessage('lng không hợp lệ'),
  query('radius_km').optional().isFloat({ gt: 0, max: 100 }).withMessage('radius_km phải > 0 và <= 100'),
  query('radius').optional().isFloat({ gt: 0, max: 100 }).withMessage('radius phải > 0 và <= 100'),
  query('university_id').optional().isInt({ min: 1 }).withMessage('university_id không hợp lệ'),
  query('sw_lat').optional().isFloat({ min: -90, max: 90 }).withMessage('sw_lat không hợp lệ'),
  query('sw_lng').optional().isFloat({ min: -180, max: 180 }).withMessage('sw_lng không hợp lệ'),
  query('ne_lat').optional().isFloat({ min: -90, max: 90 }).withMessage('ne_lat không hợp lệ'),
  query('ne_lng').optional().isFloat({ min: -180, max: 180 }).withMessage('ne_lng không hợp lệ'),
  query('has_wifi').optional().isIn(['true', 'false', '1', '0']).withMessage('has_wifi không hợp lệ'),
  query('has_ac').optional().isIn(['true', 'false', '1', '0']).withMessage('has_ac không hợp lệ'),
  query('has_parking').optional().isIn(['true', 'false', '1', '0']).withMessage('has_parking không hợp lệ'),
  query('has_private_bathroom').optional().isIn(['true', 'false', '1', '0']).withMessage('has_private_bathroom không hợp lệ'),
  query('has_kitchen').optional().isIn(['true', 'false', '1', '0']).withMessage('has_kitchen không hợp lệ'),
  query('has_security').optional().isIn(['true', 'false', '1', '0']).withMessage('has_security không hợp lệ'),
];

const listRoomsValidation = [
  query('page').optional().isInt({ min: 1 }).withMessage('page phải là số nguyên >= 1'),
  query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('limit phải từ 1 đến 50'),
  query('min_price').optional().isFloat({ min: 0 }).withMessage('min_price phải >= 0'),
  query('max_price').optional().isFloat({ min: 0 }).withMessage('max_price phải >= 0').custom((val, { req }) => {
    if (req.query.min_price !== undefined && Number(val) < Number(req.query.min_price)) {
      throw new Error('max_price phải lớn hơn hoặc bằng min_price');
    }
    return true;
  }),
  query('room_type').optional().isIn(ROOM_TYPES).withMessage('room_type không hợp lệ'),
  ...roomGeoAndAmenityValidation,
];

const mapRoomsValidation = [
  query('limit').optional().isInt({ min: 1, max: 200 }).withMessage('limit phải từ 1 đến 200'),
  query('min_price').optional().isFloat({ min: 0 }).withMessage('min_price phải >= 0'),
  query('max_price').optional().isFloat({ min: 0 }).withMessage('max_price phải >= 0'),
  query('room_type').optional().isIn(ROOM_TYPES).withMessage('room_type không hợp lệ'),
  ...roomGeoAndAmenityValidation,
];

const createRoomValidation = [
  body('title').trim().notEmpty().withMessage('Vui lòng nhập tiêu đề'),
  body('price').isFloat({ gt: 0 }).withMessage('Giá phòng phải > 0'),
  body('deposit').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Tiền cọc phải >= 0'),
  body('electricity_cost').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Tiền điện phải >= 0'),
  body('water_cost').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Tiền nước phải >= 0'),
  body('internet_cost').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Phí internet phải >= 0'),
  body('parking_fee').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Phí gửi xe phải >= 0'),
  body('area_sqm').optional().isFloat({ gt: 0 }).withMessage('Diện tích phải > 0'),
  body('max_occupants').optional().isInt({ min: 1 }).withMessage('Số người tối đa phải >= 1'),
  body('district').trim().notEmpty().withMessage('Vui lòng nhập quận/huyện'),
  body('street_address').trim().notEmpty().withMessage('Vui lòng nhập địa chỉ cụ thể'),
  body('room_type').optional().isIn(ROOM_TYPES).withMessage('room_type không hợp lệ'),
  body('latitude').optional().isFloat({ min: -90, max: 90 }).withMessage('latitude không hợp lệ'),
  body('longitude').optional().isFloat({ min: -180, max: 180 }).withMessage('longitude không hợp lệ'),
  body('amenity_ids').optional().isArray().withMessage('amenity_ids phải là mảng'),
  body('amenity_ids.*').optional().isInt({ min: 1 }).withMessage('amenity_id không hợp lệ'),
  body('gender_requirement').optional().isIn(['ANY', 'MALE', 'FEMALE']).withMessage('gender_requirement không hợp lệ'),
  body('lifestyle_tags').optional().isArray().withMessage('lifestyle_tags phải là mảng'),
  body('lifestyle_tags.*').optional().isString().withMessage('Mỗi lifestyle_tag phải là chuỗi'),
];

const updateRoomValidation = [
  ...idParamValidation,
  body('price').optional().isFloat({ gt: 0 }).withMessage('Giá phòng phải > 0'),
  body('deposit').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Tiền cọc phải >= 0'),
  body('electricity_cost').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Tiền điện phải >= 0'),
  body('water_cost').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Tiền nước phải >= 0'),
  body('internet_cost').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Phí internet phải >= 0'),
  body('parking_fee').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Phí gửi xe phải >= 0'),
  body('area_sqm').optional().isFloat({ gt: 0 }).withMessage('Diện tích phải > 0'),
  body('max_occupants').optional().isInt({ min: 1 }).withMessage('Số người tối đa phải >= 1'),
  body('room_type').optional().isIn(ROOM_TYPES).withMessage('room_type không hợp lệ'),
  body('room_status').optional().isIn(ROOM_STATUSES).withMessage('room_status không hợp lệ'),
  body('latitude').optional().isFloat({ min: -90, max: 90 }).withMessage('latitude không hợp lệ'),
  body('longitude').optional().isFloat({ min: -180, max: 180 }).withMessage('longitude không hợp lệ'),
  body('amenity_ids').optional().isArray().withMessage('amenity_ids phải là mảng'),
  body('amenity_ids.*').optional().isInt({ min: 1 }).withMessage('amenity_id không hợp lệ'),
  body('gender_requirement').optional().isIn(['ANY', 'MALE', 'FEMALE']).withMessage('gender_requirement không hợp lệ'),
  body('lifestyle_tags').optional().isArray().withMessage('lifestyle_tags phải là mảng'),
  body('lifestyle_tags.*').optional().isString().withMessage('Mỗi lifestyle_tag phải là chuỗi'),
];

// ─── LANDLORD ONLY (Đặt /landlord/my-rooms & /upload-images trước /:id) ──────
router.get('/landlord/my-rooms', auth, authorize('LANDLORD'), getMyRooms);   // GET /api/rooms/landlord/my-rooms
router.post('/upload-images', auth, authorize('LANDLORD'), upload.array('images', 10), uploadRoomImages);

// ─── PUBLIC (Sinh viên không cần đăng nhập để xem danh sách & chi tiết) ───────
router.get('/', listRoomsValidation, validate, getRooms);                      // GET /api/rooms
router.get('/map', mapRoomsValidation, validate, getRoomsOnMap);               // GET /api/rooms/map (Map View)
router.get('/compare', compareRooms);                                          // GET /api/rooms/compare?ids=1,2
router.get('/:id/reviews', idParamValidation, validate, getRoomReviews);       // GET /api/rooms/:id/reviews
router.get('/:id', optionalAuth, idParamValidation, validate, getRoomById);    // GET /api/rooms/:id

// ─── LANDLORD ONLY (Cần đăng nhập + role LANDLORD) ────────────────────────────
router.post('/', auth, authorize('LANDLORD'), createRoomValidation, validate, createRoom);   // POST /api/rooms
router.put('/:id', auth, authorize('LANDLORD'), updateRoomValidation, validate, updateRoom); // PUT /api/rooms/:id
router.delete('/:id', auth, authorize('LANDLORD'), idParamValidation, validate, deleteRoom); // DELETE /api/rooms/:id

module.exports = router;

