const express = require('express');
const router = express.Router();
const { param, query } = require('express-validator');
const { auth, authorize } = require('../middleware/auth.middleware');
const validate = require('../middleware/validate');
const { Notification } = require('../models');
const {
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  registerDeviceToken,
} = require('../controllers/notification.controller');

const listNotificationsValidation = [
  query('page')
    .optional()
    .isInt({ min: 1 })
    .withMessage('page phải là số nguyên >= 1'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 50 })
    .withMessage('limit phải từ 1 đến 50'),
  query('is_read')
    .optional()
    .isIn(['true', 'false'])
    .withMessage('is_read phải là true hoặc false'),
  query('type')
    .optional()
    .isIn(Notification.NOTIFICATION_TYPES)
    .withMessage('type thông báo không hợp lệ'),
];

const idParamValidation = [
  param('id')
    .isInt({ min: 1 })
    .withMessage('ID thông báo không hợp lệ'),
];

// Tất cả API Notifications yêu cầu JWT hợp lệ và chỉ cho phép STUDENT hoặc LANDLORD
router.use(auth, authorize('STUDENT', 'LANDLORD'));

// Đặt /unread-count, /read-all, /device-token trước các route có param :id
router.get('/', listNotificationsValidation, validate, getNotifications);
router.get('/unread-count', getUnreadCount);
router.patch('/read-all', markAllAsRead);
router.post('/device-token', registerDeviceToken);
router.patch('/:id/read', idParamValidation, validate, markAsRead);
router.delete('/:id', idParamValidation, validate, deleteNotification);

module.exports = router;
