const { Notification, DeviceToken } = require('../models');

const toBigIntJsonValue = (val) => {
  if (val === null || val === undefined) return null;
  const num = Number(val);
  return Number.isSafeInteger(num) ? num : String(val);
};

const parsePositiveIntId = (val) => {
  if (!/^\d+$/.test(String(val))) return null;
  const parsed = Number(val);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

const formatNotification = (record) => {
  const plain = record && typeof record.get === 'function' ? record.get({ plain: true }) : record;
  return {
    id: toBigIntJsonValue(plain.id),
    user_id: toBigIntJsonValue(plain.user_id),
    title: plain.title,
    content: plain.content,
    type: plain.type,
    reference_id: toBigIntJsonValue(plain.reference_id),
    reference_type: plain.reference_type ?? null,
    is_read: Boolean(plain.is_read),
    read_at: plain.read_at ?? null,
    created_at: plain.created_at,
  };
};

/**
 * GET /api/notifications
 * Lấy danh sách thông báo của người dùng đăng nhập (phân trang, lọc is_read & type)
 */
const getNotifications = async (req, res, next) => {
  try {
    const currentUserId = req.userId;
    const { page = 1, limit = 20, is_read, type } = req.query;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    // Luôn lọc theo req.userId từ JWT, bỏ qua mọi user_id từ client
    const where = { user_id: currentUserId };

    if (is_read !== undefined) {
      where.is_read = String(is_read).toLowerCase() === 'true';
    }
    if (type !== undefined) {
      where.type = type;
    }

    const [{ count, rows }, unreadCount] = await Promise.all([
      Notification.findAndCountAll({
        where,
        order: [
          ['created_at', 'DESC'],
          ['id', 'DESC'],
        ],
        limit: limitNum,
        offset,
      }),
      Notification.count({
        where: {
          user_id: currentUserId,
          is_read: false,
        },
      }),
    ]);

    const total = Number(count) || 0;
    const totalPages = Math.ceil(total / limitNum) || 1;

    return res.json({
      success: true,
      message: 'Lấy danh sách thông báo thành công',
      data: {
        notifications: rows.map(formatNotification),
        unread_count: Number(unreadCount) || 0,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          total_pages: totalPages,
          has_more: offset + limitNum < total,
        },
      },
    });
  } catch (error) {
    console.error('❌ [getNotifications Error]:', error);
    next(error);
  }
};

/**
 * GET /api/notifications/unread-count
 * Trả về số lượng thông báo chưa đọc của user hiện tại
 */
const getUnreadCount = async (req, res, next) => {
  try {
    const unreadCount = await Notification.count({
      where: {
        user_id: req.userId,
        is_read: false,
      },
    });

    return res.json({
      success: true,
      message: 'Lấy số lượng thông báo chưa đọc thành công',
      data: {
        unread_count: Number(unreadCount) || 0,
      },
    });
  } catch (error) {
    console.error('❌ [getUnreadCount Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/notifications/:id/read
 * Đánh dấu 1 thông báo thuộc req.userId là đã đọc (idempotent, giữ nguyên read_at cũ nếu đã đọc)
 */
const markAsRead = async (req, res, next) => {
  try {
    const notificationId = parsePositiveIntId(req.params.id);
    if (!notificationId) {
      return res.status(400).json({
        success: false,
        message: 'ID thông báo không hợp lệ',
      });
    }

    const notification = await Notification.findOne({
      where: {
        id: notificationId,
        user_id: req.userId,
      },
    });

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy thông báo',
      });
    }

    if (!notification.is_read) {
      notification.is_read = true;
      notification.read_at = new Date();
      await notification.save();
    }

    return res.json({
      success: true,
      message: 'Đã đánh dấu thông báo là đã đọc',
      data: formatNotification(notification),
    });
  } catch (error) {
    console.error('❌ [markAsRead Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/notifications/read-all
 * Đánh dấu toàn bộ thông báo chưa đọc của user hiện tại là đã đọc
 */
const markAllAsRead = async (req, res, next) => {
  try {
    const [updatedCount] = await Notification.update(
      {
        is_read: true,
        read_at: new Date(),
      },
      {
        where: {
          user_id: req.userId,
          is_read: false,
        },
      }
    );

    return res.json({
      success: true,
      message: 'Đã đánh dấu tất cả thông báo là đã đọc',
      data: {
        updated_count: Number(updatedCount) || 0,
      },
    });
  } catch (error) {
    console.error('❌ [markAllAsRead Error]:', error);
    next(error);
  }
};

/**
 * DELETE /api/notifications/:id
 * Xóa thông báo thuộc user hiện tại
 */
const deleteNotification = async (req, res, next) => {
  try {
    const notificationId = parsePositiveIntId(req.params.id);
    if (!notificationId) {
      return res.status(400).json({
        success: false,
        message: 'ID thông báo không hợp lệ',
      });
    }

    const deletedCount = await Notification.destroy({
      where: {
        id: notificationId,
        user_id: req.userId,
      },
    });

    if (!deletedCount) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy thông báo',
      });
    }

    return res.json({
      success: true,
      message: 'Xóa thông báo thành công',
      data: {
        id: notificationId,
      },
    });
  } catch (error) {
    console.error('❌ [deleteNotification Error]:', error);
    next(error);
  }
};

/**
 * POST /api/notifications/device-token
 * Đăng ký FCM token để nhận push notification trên thiết bị
 */
const registerDeviceToken = async (req, res, next) => {
  try {
    const { fcm_token, platform = 'ANDROID' } = req.body || {};
    if (!fcm_token || !String(fcm_token).trim()) {
      return res.status(400).json({ success: false, message: 'fcm_token không được để trống' });
    }
    const tokenStr = String(fcm_token).trim();
    const existing = await DeviceToken.findOne({ where: { fcm_token: tokenStr } });
    if (existing) {
      existing.user_id = req.userId;
      existing.platform = platform;
      await existing.save();
    } else {
      await DeviceToken.create({
        user_id: req.userId,
        fcm_token: tokenStr,
        platform,
      });
    }
    return res.json({ success: true, message: 'Đăng ký thiết bị nhận thông báo thành công' });
  } catch (error) {
    console.error('❌ [registerDeviceToken Error]:', error);
    next(error);
  }
};

module.exports = {
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  registerDeviceToken,
  formatNotification,
};
