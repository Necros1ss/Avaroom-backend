const { Appointment, Room, RoomImage, User, LandlordUser, Review } = require('../models');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const env = require('../config/env');
const { formatRoomForApp, resolveImageUrl } = require('./room.controller');
const { createNotification } = require('../services/notification.service');

const isPositiveInt = (val) => /^\d+$/.test(String(val)) && Number(val) > 0;
const VALID_APPOINTMENT_STATUSES = ['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'COMPLETED'];

/**
 * GET /api/landlord/appointments
 * Lấy danh sách lịch hẹn của phòng do chủ trọ quản lý
 * Query: status, page, limit, room_id
 */
const getLandlordAppointments = async (req, res, next) => {
  try {
    const landlordId = req.user.id;
    const { status, page = 1, limit = 10, room_id } = req.query;

    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const offset = (pageNum - 1) * limitNum;

    if (status && !VALID_APPOINTMENT_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Trạng thái lịch hẹn không hợp lệ',
      });
    }

    if (room_id !== undefined && room_id !== '') {
      if (!isPositiveInt(room_id)) {
        return res.status(400).json({
          success: false,
          message: 'room_id không hợp lệ',
        });
      }
      const room = await Room.findOne({ where: { id: room_id, landlord_id: landlordId } });
      if (!room) {
        return res.status(404).json({
          success: false,
          message: 'Phòng không tồn tại hoặc bạn không có quyền truy cập',
        });
      }
    }

    // Build where clause for appointments
    const where = { landlord_id: landlordId };
    if (status) where.status = status;
    if (room_id) where.room_id = room_id;

    const { count, rows: appointments } = await Appointment.findAndCountAll({
      where,
      include: [
        {
          model: Room,
          as: 'room',
          attributes: ['id', 'title', 'price', 'street_address', 'ward', 'district', 'province'],
          include: [
            {
              model: RoomImage,
              as: 'images',
              attributes: ['id', 'image_url', 'is_cover'],
              required: false,
            },
          ],
        },
        {
          model: User,
          as: 'student',
          attributes: ['id', 'full_name', 'phone_number', 'avatar_url'],
        },
      ],
      order: [
        ['appointment_date', 'DESC'],
        ['start_time', 'DESC'],
      ],
      limit: limitNum,
      offset,
      distinct: true,
    });

    const data = appointments.map((item) => {
      const plain = item.get({ plain: true });
      const images = plain.room?.images || [];
      const coverImg = images.find((i) => i.is_cover) || images[0];

      return {
        id: plain.id,
        appointment_date: plain.appointment_date,
        start_time: plain.start_time ? plain.start_time.slice(0, 5) : null,
        end_time: plain.end_time ? plain.end_time.slice(0, 5) : null,
        status: plain.status,
        student_note: plain.student_note,
        rejection_reason: plain.rejection_reason,
        created_at: plain.created_at,
        room: plain.room
          ? {
              id: plain.room.id,
              title: plain.room.title,
              price: plain.room.price,
              address: `${plain.room.street_address}, ${plain.room.ward}, ${plain.room.district}, ${plain.room.province}`,
              thumbnail_url: coverImg ? resolveImageUrl(coverImg.image_url) : null,
            }
          : null,
        student: plain.student
          ? {
              ...plain.student,
              phone_number: ['CONFIRMED', 'COMPLETED'].includes(plain.status) ? plain.student.phone_number : null,
            }
          : null,
      };
    });

    return res.json({
      success: true,
      total: count,
      page: pageNum,
      totalPages: Math.ceil(count / limitNum),
      data,
    });
  } catch (error) {
    console.error('❌ [getLandlordAppointments Error]:', error);
    next(error);
  }
};

/**
 * GET /api/landlord/appointments/:id
 * Chi tiết lịch hẹn cho chủ trọ
 */
const getLandlordAppointmentDetail = async (req, res, next) => {
  try {
    const landlordId = req.user.id;
    const { id } = req.params;

    if (!isPositiveInt(id)) {
      return res.status(400).json({
        success: false,
        message: 'ID lịch hẹn không hợp lệ',
      });
    }

    const appointment = await Appointment.findOne({
      where: { id, landlord_id: landlordId },
      include: [
        {
          model: Room,
          as: 'room',
          include: [
            {
              model: RoomImage,
              as: 'images',
              attributes: ['id', 'image_url', 'is_cover'],
            },
          ],
        },
        {
          model: User,
          as: 'student',
          attributes: ['id', 'full_name', 'phone_number', 'avatar_url'],
        },
      ],
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: 'Lịch hẹn không tồn tại hoặc bạn không có quyền truy cập',
      });
    }

    const plain = appointment.get({ plain: true });
    const images = plain.room?.images || [];
    const coverImg = images.find((i) => i.is_cover) || images[0];

    return res.json({
      success: true,
      data: {
        id: plain.id,
        appointment_date: plain.appointment_date,
        start_time: plain.start_time ? plain.start_time.slice(0, 5) : null,
        end_time: plain.end_time ? plain.end_time.slice(0, 5) : null,
        status: plain.status,
        student_note: plain.student_note,
        rejection_reason: plain.rejection_reason,
        cancellation_reason: plain.cancellation_reason,
        created_at: plain.created_at,
        room: plain.room
          ? {
              id: plain.room.id,
              title: plain.room.title,
              price: plain.room.price,
              address: `${plain.room.street_address}, ${plain.room.ward}, ${plain.room.district}, ${plain.room.province}`,
              thumbnail_url: coverImg ? resolveImageUrl(coverImg.image_url) : null,
            }
          : null,
        student: plain.student
          ? {
              ...plain.student,
              phone_number: ['CONFIRMED', 'COMPLETED'].includes(plain.status) ? plain.student.phone_number : null,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('❌ [getLandlordAppointmentDetail Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/landlord/appointments/:id/confirm
 * Chủ trọ xác nhận lịch hẹn
 */
const confirmAppointment = async (req, res, next) => {
  try {
    const landlordId = req.user.id;
    const { id } = req.params;

    if (!isPositiveInt(id)) {
      return res.status(400).json({
        success: false,
        message: 'ID lịch hẹn không hợp lệ',
      });
    }

    const appointment = await Appointment.findOne({
      where: { id, landlord_id: landlordId },
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: 'Lịch hẹn không tồn tại hoặc bạn không có quyền xác nhận',
      });
    }

    if (appointment.status !== 'PENDING') {
      return res.status(400).json({
        success: false,
        message: `Không thể xác nhận lịch hẹn ở trạng thái ${appointment.status}`,
      });
    }

    appointment.status = 'CONFIRMED';
    await appointment.save();

    createNotification({
      userId: appointment.student_id,
      title: 'Lịch hẹn đã được xác nhận',
      body: `Chủ trọ đã xác nhận lịch xem phòng ngày ${appointment.appointment_date} lúc ${appointment.start_time}.`,
      type: 'APPOINTMENT',
      referenceId: appointment.id,
    });

    return res.json({
      success: true,
      message: 'Xác nhận lịch hẹn thành công',
      data: { id: appointment.id, status: appointment.status },
    });
  } catch (error) {
    console.error('❌ [confirmAppointment Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/landlord/appointments/:id/reject
 * Chủ trọ từ chối lịch hẹn
 * Body: { rejection_reason }
 */
const rejectAppointment = async (req, res, next) => {
  try {
    const landlordId = req.user.id;
    const { id } = req.params;
    const { rejection_reason } = req.body || {};

    if (!isPositiveInt(id)) {
      return res.status(400).json({
        success: false,
        message: 'ID lịch hẹn không hợp lệ',
      });
    }

    const appointment = await Appointment.findOne({
      where: { id, landlord_id: landlordId },
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: 'Lịch hẹn không tồn tại hoặc bạn không có quyền từ chối',
      });
    }

    if (appointment.status !== 'PENDING') {
      return res.status(400).json({
        success: false,
        message: `Không thể từ chối lịch hẹn ở trạng thái ${appointment.status}`,
      });
    }

    appointment.status = 'REJECTED';
    appointment.rejection_reason = rejection_reason || 'Chủ trọ từ chối lịch hẹn';
    await appointment.save();

    createNotification({
      userId: appointment.student_id,
      title: 'Lịch hẹn đã bị từ chối',
      body: `Chủ trọ đã từ chối lịch xem phòng ngày ${appointment.appointment_date} lúc ${appointment.start_time}. Lý do: ${appointment.rejection_reason}`,
      type: 'APPOINTMENT',
      referenceId: appointment.id,
    });

    return res.json({
      success: true,
      message: 'Từ chối lịch hẹn thành công',
      data: { id: appointment.id, status: appointment.status, rejection_reason: appointment.rejection_reason },
    });
  } catch (error) {
    console.error('❌ [rejectAppointment Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/landlord/appointments/:id/complete
 * Chủ trọ đánh dấu lịch hẹn đã xem / hoàn thành
 */
const completeAppointment = async (req, res, next) => {
  try {
    const landlordId = req.user.id;
    const { id } = req.params;

    if (!isPositiveInt(id)) {
      return res.status(400).json({
        success: false,
        message: 'ID lịch hẹn không hợp lệ',
      });
    }

    const appointment = await Appointment.findOne({
      where: { id, landlord_id: landlordId },
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: 'Lịch hẹn không tồn tại hoặc bạn không có quyền cập nhật',
      });
    }

    if (appointment.status !== 'CONFIRMED') {
      return res.status(400).json({
        success: false,
        message: `Chỉ có thể hoàn thành lịch hẹn đã xác nhận (hiện tại: ${appointment.status})`,
      });
    }

    appointment.status = 'COMPLETED';
    await appointment.save();

    createNotification({
      userId: appointment.student_id,
      title: 'Lịch hẹn xem phòng đã hoàn thành',
      body: `Chủ trọ đã xác nhận hoàn thành buổi xem phòng ngày ${appointment.appointment_date} lúc ${appointment.start_time}.`,
      type: 'APPOINTMENT',
      referenceId: appointment.id,
    });

    return res.json({
      success: true,
      message: 'Đánh dấu hoàn thành lịch hẹn thành công',
      data: { id: appointment.id, status: appointment.status },
    });
  } catch (error) {
    console.error('❌ [completeAppointment Error]:', error);
    next(error);
  }
};

/**
 * GET /api/landlord/profile
 * Lấy profile của chủ trọ
 */
const getLandlordProfile = async (req, res, next) => {
  try {
    const landlordId = req.user.id;

    const landlord = await User.findOne({
      where: { id: landlordId, role: 'LANDLORD' },
      include: [
        {
          model: LandlordUser,
          as: 'landlordProfile',
          attributes: [
            'phone_number',
            'contact_address',
            'identity_card_number',
            'cccd_full_name',
            'date_of_birth',
            'gender',
            'place_of_origin',
            'place_of_residence',
            'issue_date',
            'issue_place',
          ],
        },
      ],
      attributes: ['id', 'email', 'full_name', 'phone_number', 'avatar_url', 'role', 'status', 'created_at'],
    });

    if (!landlord) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy thông tin chủ trọ',
      });
    }

    return res.json({
      success: true,
      data: landlord,
    });
  } catch (error) {
    console.error('❌ [getLandlordProfile Error]:', error);
    next(error);
  }
};

/**
 * PUT /api/landlord/profile
 * Cập nhật profile của chủ trọ
 */
const updateLandlordProfile = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const landlordId = req.user.id;
    const { full_name, phone_number, avatar_url, contact_address } = req.body || {};

    const landlord = await User.findOne({
      where: { id: landlordId, role: 'LANDLORD' },
      transaction,
    });
    if (!landlord) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy thông tin chủ trọ',
      });
    }

    if (full_name !== undefined) landlord.full_name = full_name;
    if (phone_number !== undefined) landlord.phone_number = phone_number;
    if (avatar_url !== undefined) landlord.avatar_url = avatar_url;
    await landlord.save({ transaction });

    let landlordProfile = await LandlordUser.findOne({
      where: { user_id: landlordId },
      transaction,
    });
    if (contact_address !== undefined) {
      if (landlordProfile) {
        landlordProfile.contact_address = contact_address;
        await landlordProfile.save({ transaction });
      } else {
        landlordProfile = await LandlordUser.create(
          { user_id: landlordId, contact_address },
          { transaction }
        );
      }
    }

    await transaction.commit();

    return res.json({
      success: true,
      message: 'Cập nhật thông tin thành công',
      data: {
        ...landlord.toJSON(),
        contact_address: landlordProfile ? landlordProfile.contact_address : null,
      },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({
        success: false,
        message: 'Số điện thoại đã được sử dụng bởi tài khoản khác',
      });
    }
    console.error('❌ [updateLandlordProfile Error]:', error);
    next(error);
  }
};

/**
 * GET /api/landlord/public/:id
 * Hồ sơ công khai của chủ trọ (cho sinh viên xem)
 */
const getPublicLandlordProfile = async (req, res, next) => {
  try {
    const landlordId = Number(req.params.id);
    if (!Number.isInteger(landlordId) || landlordId <= 0) {
      return res.status(400).json({ success: false, message: 'ID chủ trọ không hợp lệ' });
    }

    const landlord = await User.findOne({
      where: { id: landlordId, role: 'LANDLORD' },
      attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'status', 'created_at'],
    });
    if (!landlord) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy chủ trọ' });
    }

    const [profile, rooms, reviews] = await Promise.all([
      LandlordUser.findOne({ where: { user_id: landlordId } }),
      Room.findAll({
        where: {
          landlord_id: landlordId,
          room_status: 'AVAILABLE',
          approval_status: env.NODE_ENV === 'production'
            ? 'APPROVED'
            : { [Op.in]: ['APPROVED', 'PENDING'] },
        },
        include: [{ model: RoomImage, as: 'images', attributes: ['id', 'image_url', 'is_cover', 'display_order'] }],
        order: [['created_at', 'DESC']],
        limit: 20,
      }),
      Review.findAll({
        include: [{ model: Room, as: 'room', where: { landlord_id: landlordId }, attributes: [], required: true }],
        attributes: ['rating'],
      }),
    ]);

    const reviewCount = reviews.length;
    const avgRating = reviewCount > 0
      ? Math.round((reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / reviewCount) * 10) / 10
      : 0;

    return res.json({
      success: true,
      data: {
        id: Number(landlord.id),
        full_name: landlord.full_name,
        avatar_url: landlord.avatar_url || null,
        phone_number: landlord.phone_number || null,
        is_verified: Boolean(profile && profile.identity_card_number),
        contact_address: profile ? profile.contact_address : null,
        created_at: landlord.created_at,
        total_rooms: rooms.length,
        average_rating: avgRating,
        review_count: reviewCount,
        rooms: rooms.map((r) => formatRoomForApp(r)),
      },
    });
  } catch (error) {
    console.error('❌ [getPublicLandlordProfile Error]:', error);
    next(error);
  }
};

/**
 * GET /api/landlord/stats
 * Thống kê tổng quan cho chủ trọ (hỗ trợ ?period=week|month|quarter|year)
 */
const getLandlordStats = async (req, res, next) => {
  try {
    const landlordId = req.user.id;
    const period = String(req.query.period || 'all').toLowerCase();
    const daysMap = { week: 7, month: 30, quarter: 90, year: 365 };
    const sinceDate = daysMap[period]
      ? new Date(Date.now() - daysMap[period] * 24 * 60 * 60 * 1000)
      : null;

    const apptDateFilter = sinceDate ? { created_at: { [Op.gte]: sinceDate } } : {};

    const [totalRooms, totalViews, pendingAppointments, confirmedAppointments, completedAppointments, reviews] = await Promise.all([
      Room.count({ where: { landlord_id: landlordId } }),
      Room.sum('view_count', { where: { landlord_id: landlordId } }),
      Appointment.count({ where: { landlord_id: landlordId, status: 'PENDING', ...apptDateFilter } }),
      Appointment.count({ where: { landlord_id: landlordId, status: 'CONFIRMED', ...apptDateFilter } }),
      Appointment.count({ where: { landlord_id: landlordId, status: 'COMPLETED', ...apptDateFilter } }),
      Review.findAll({
        include: [{ model: Room, as: 'room', where: { landlord_id: landlordId }, attributes: [], required: true }],
        attributes: ['rating'],
      }),
    ]);

    const reviewCount = reviews.length;
    const avgRating = reviewCount > 0
      ? Math.round((reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / reviewCount) * 10) / 10
      : 0;

    return res.json({
      success: true,
      data: {
        period,
        total_rooms: totalRooms,
        total_views: Number(totalViews) || 0,
        pending_appointments: pendingAppointments,
        confirmed_appointments: confirmedAppointments,
        completed_appointments: completedAppointments,
        average_rating: avgRating,
        review_count: reviewCount,
      },
    });
  } catch (error) {
    console.error('❌ [getLandlordStats Error]:', error);
    next(error);
  }
};

module.exports = {
  getLandlordAppointments,
  getLandlordAppointmentDetail,
  confirmAppointment,
  rejectAppointment,
  completeAppointment,
  getLandlordProfile,
  updateLandlordProfile,
  getPublicLandlordProfile,
  getLandlordStats,
};