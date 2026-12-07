const { Report, Room, User } = require('../models');

const isPositiveInt = (value) => {
  const num = Number(value);
  return Number.isInteger(num) && num > 0;
};

const createReport = async (req, res, next) => {
  try {
    const {
      reported_room_id,
      reported_user_id,
      reason,
      description,
      evidence_images,
    } = req.body || {};

    if (!reported_room_id && !reported_user_id) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp phòng trọ hoặc người dùng cần báo cáo',
      });
    }

    if (!Report.REPORT_REASONS.includes(reason)) {
      return res.status(400).json({
        success: false,
        message: 'Lý do báo cáo không hợp lệ',
      });
    }

    const cleanDesc = typeof description === 'string' ? description.trim() : '';
    if (cleanDesc.length < 5 || cleanDesc.length > 1000) {
      return res.status(400).json({
        success: false,
        message: 'Mô tả chi tiết phải từ 5 đến 1000 ký tự',
      });
    }

    let targetRoomId = null;
    let targetUserId = null;

    if (reported_room_id !== undefined && reported_room_id !== null && reported_room_id !== '') {
      if (!isPositiveInt(reported_room_id)) {
        return res.status(400).json({ success: false, message: 'reported_room_id không hợp lệ' });
      }
      const room = await Room.findByPk(Number(reported_room_id), { attributes: ['id', 'landlord_id'] });
      if (!room) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy phòng trọ bị báo cáo' });
      }
      if (Number(room.landlord_id) === Number(req.userId)) {
        return res.status(400).json({ success: false, message: 'Không thể tự báo cáo tin đăng của chính bạn' });
      }
      targetRoomId = Number(room.id);
      targetUserId = Number(room.landlord_id);
    }

    if (reported_user_id !== undefined && reported_user_id !== null && reported_user_id !== '') {
      if (!isPositiveInt(reported_user_id)) {
        return res.status(400).json({ success: false, message: 'reported_user_id không hợp lệ' });
      }
      const userIdNum = Number(reported_user_id);
      if (userIdNum === Number(req.userId)) {
        return res.status(400).json({ success: false, message: 'Không thể tự báo cáo tài khoản của chính bạn' });
      }
      const targetUser = await User.findByPk(userIdNum, { attributes: ['id'] });
      if (!targetUser) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản bị báo cáo' });
      }
      targetUserId = Number(targetUser.id);
    }

    const safeEvidence = Array.isArray(evidence_images)
      ? evidence_images.filter((url) => typeof url === 'string' && url.trim()).slice(0, 5)
      : [];

    const report = await Report.create({
      reporter_id: req.userId,
      reported_room_id: targetRoomId,
      reported_user_id: targetUserId,
      reason,
      description: cleanDesc,
      evidence_images: safeEvidence,
    });

    return res.status(201).json({
      success: true,
      message: 'Đã gửi báo cáo vi phạm. Cảm ơn bạn đã phản hồi!',
      data: {
        id: report.id,
        status: report.status,
        reason: report.reason,
        created_at: report.created_at,
      },
    });
  } catch (error) {
    next(error);
  }
};

const getMyReports = async (req, res, next) => {
  try {
    const reports = await Report.findAll({
      where: { reporter_id: req.userId },
      order: [['created_at', 'DESC']],
      limit: 50,
    });
    return res.json({
      success: true,
      data: { reports },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createReport,
  getMyReports,
};
