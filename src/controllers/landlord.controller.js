const { Appointment, Room, RoomImage, User, LandlordUser } = require('../models');
const { sequelize } = require('../config/database');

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
              thumbnail_url: coverImg ? coverImg.image_url : null,
            }
          : null,
        student: plain.student
          ? {
              ...plain.student,
              phone_number: plain.status === 'CONFIRMED' ? plain.student.phone_number : null,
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
              thumbnail_url: coverImg ? coverImg.image_url : null,
            }
          : null,
        student: plain.student
          ? {
              ...plain.student,
              phone_number: plain.status === 'CONFIRMED' ? plain.student.phone_number : null,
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
          attributes: ['phone_number', 'contact_address'],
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
    await transaction.rollback();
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
 * GET /api/landlord/stats
 * Thống kê tổng quan cho chủ trọ
 */
const getLandlordStats = async (req, res, next) => {
  try {
    const landlordId = req.user.id;

    const [totalRooms, pendingAppointments, confirmedAppointments, completedAppointments] = await Promise.all([
      Room.count({ where: { landlord_id: landlordId } }),
      Appointment.count({ where: { landlord_id: landlordId, status: 'PENDING' } }),
      Appointment.count({ where: { landlord_id: landlordId, status: 'CONFIRMED' } }),
      Appointment.count({ where: { landlord_id: landlordId, status: 'COMPLETED' } }),
    ]);

    return res.json({
      success: true,
      data: {
        total_rooms: totalRooms,
        pending_appointments: pendingAppointments,
        confirmed_appointments: confirmedAppointments,
        completed_appointments: completedAppointments,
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
  getLandlordProfile,
  updateLandlordProfile,
  getLandlordStats,
};