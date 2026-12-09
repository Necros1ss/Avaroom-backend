const { Appointment, Room, RoomImage, User } = require('../models');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { createNotification } = require('../services/notification.service');
const { resolveImageUrl } = require('./room.controller');

/**
 * Chuẩn hóa chuỗi thời gian HH:mm sang dạng chuẩn HH:mm:ss
 */
const normalizeTime = (timeStr) => {
  if (!timeStr) return null;
  const parts = timeStr.trim().split(':');
  if (parts.length === 2) {
    const h = parts[0].padStart(2, '0');
    const m = parts[1].padStart(2, '0');
    return `${h}:${m}:00`;
  }
  if (parts.length === 3) {
    const h = parts[0].padStart(2, '0');
    const m = parts[1].padStart(2, '0');
    const s = parts[2].padStart(2, '0');
    return `${h}:${m}:${s}`;
  }
  return timeStr;
};

/**
 * Tính toán end_time mặc định (thường là 45 phút - 1 tiếng sau start_time nếu không truyền)
 */
const calculateEndTime = (startTimeStr, durationMinutes = 60) => {
  const norm = normalizeTime(startTimeStr);
  const [h, m, s] = norm.split(':').map(Number);
  const date = new Date(2000, 0, 1, h, m, s || 0);
  date.setMinutes(date.getMinutes() + durationMinutes);
  const endH = String(date.getHours()).padStart(2, '0');
  const endM = String(date.getMinutes()).padStart(2, '0');
  const endS = String(date.getSeconds()).padStart(2, '0');
  return `${endH}:${endM}:${endS}`;
};

const getVietnamNowParts = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    time: `${hour}:${map.minute}:${map.second}`,
  };
};

const parseAndValidateSlot = (appointment_date, start_time, end_time, now = new Date()) => {
  if (!appointment_date || !start_time) {
    return { error: 'Vui lòng cung cấp đầy đủ: appointment_date (YYYY-MM-DD), start_time (HH:mm)' };
  }

  const dateStr = String(appointment_date).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { error: 'Định dạng ngày hẹn không hợp lệ (YYYY-MM-DD)' };
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const checkDate = new Date(Date.UTC(y, m - 1, d));
  if (
    checkDate.getUTCFullYear() !== y ||
    checkDate.getUTCMonth() + 1 !== m ||
    checkDate.getUTCDate() !== d
  ) {
    return { error: 'Ngày hẹn không hợp lệ' };
  }

  const reqStartTime = normalizeTime(start_time);
  const reqEndTime = end_time ? normalizeTime(end_time) : calculateEndTime(start_time, 60);

  const isValidTime = (t) => {
    const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(t || '');
    if (!match) return false;
    const hh = Number(match[1]);
    const mm = Number(match[2]);
    const ss = Number(match[3]);
    return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59;
  };
  if (!isValidTime(reqStartTime) || !isValidTime(reqEndTime)) {
    return { error: 'Khung giờ hẹn không hợp lệ (HH:mm)' };
  }

  const vnNow = getVietnamNowParts(now);
  if (dateStr < vnNow.date) {
    return { error: 'Không thể đặt lịch xem phòng vào ngày trong quá khứ' };
  }
  if (dateStr === vnNow.date && reqStartTime <= vnNow.time) {
    return { error: 'Không thể đặt khung giờ đã qua trong ngày hôm nay' };
  }

  if (reqEndTime <= reqStartTime) {
    return { error: 'Thời gian kết thúc phải sau thời gian bắt đầu' };
  }

  return { reqStartTime, reqEndTime };
};

/**
 * GET /api/student/appointments/occupied-slots
 * Lấy danh sách các khung giờ đã có người đặt trong một ngày cho phòng cụ thể
 * Query: roomId, date (YYYY-MM-DD)
 */
const getOccupiedSlots = async (req, res, next) => {
  try {
    const { roomId, date } = req.query;

    if (!roomId || !date) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp roomId và date (định dạng YYYY-MM-DD)',
      });
    }

    // Các lịch hẹn hợp lệ làm chiếm khung giờ: PENDING hoặc CONFIRMED
    const appointments = await Appointment.findAll({
      where: {
        room_id: roomId,
        appointment_date: date,
        status: {
          [Op.in]: ['PENDING', 'CONFIRMED'],
        },
      },
      attributes: ['id', 'start_time', 'end_time', 'status'],
      order: [['start_time', 'ASC']],
    });

    const occupiedSlots = appointments.map((app) => ({
      start_time: app.start_time ? app.start_time.slice(0, 5) : null,
      end_time: app.end_time ? app.end_time.slice(0, 5) : null,
      status: app.status,
    }));

    return res.json({
      success: true,
      room_id: Number(roomId),
      date,
      occupied_slots: occupiedSlots,
    });
  } catch (error) {
    console.error('❌ [getOccupiedSlots Error]:', error);
    next(error);
  }
};

/**
 * POST /api/student/appointments
 * Sinh viên đặt lịch xem phòng
 * Body: { room_id, appointment_date, start_time, end_time, student_note }
 */
const createAppointment = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const studentId = req.user.id;
    const { room_id, appointment_date, start_time, end_time, student_note } = req.body;

    // 1. Validate đầu vào trước khi truy vấn DB
    if (!room_id || !appointment_date || !start_time) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ: room_id, appointment_date (YYYY-MM-DD), start_time (HH:mm)',
      });
    }

    const slot = parseAndValidateSlot(appointment_date, start_time, end_time);
    if (slot.error) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: slot.error });
    }
    const { reqStartTime, reqEndTime } = slot;

    // 2. Khóa dòng Room trong transaction để chống double booking (TOCTOU)
    const room = await Room.findByPk(room_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!room) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Phòng trọ không tồn tại',
      });
    }

    if (room.room_status !== 'AVAILABLE') {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Phòng trọ hiện không khả dụng để đặt lịch xem',
      });
    }

    // 3. Kiểm tra sinh viên đã có lịch hẹn PENDING hoặc CONFIRMED cho phòng này chưa
    const existingStudentAppointment = await Appointment.findOne({
      where: {
        room_id: room.id,
        student_id: studentId,
        status: { [Op.in]: ['PENDING', 'CONFIRMED'] },
      },
      transaction,
    });

    if (existingStudentAppointment) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Bạn đã gửi yêu cầu xem phòng rồi',
        already_booked: true,
        data: existingStudentAppointment,
      });
    }

    // 4. Kiểm tra xung đột khung giờ (Collision Detection)
    const conflictingAppointment = await Appointment.findOne({
      where: {
        room_id: room.id,
        appointment_date,
        status: { [Op.in]: ['PENDING', 'CONFIRMED'] },
        [Op.and]: [
          { start_time: { [Op.lt]: reqEndTime } },
          {
            [Op.or]: [
              { end_time: { [Op.gt]: reqStartTime } },
              { end_time: null, start_time: reqStartTime },
            ],
          },
        ],
      },
      transaction,
    });

    if (conflictingAppointment) {
      await transaction.rollback();
      const conflictStart = conflictingAppointment.start_time ? conflictingAppointment.start_time.slice(0, 5) : '';
      const conflictEnd = conflictingAppointment.end_time ? conflictingAppointment.end_time.slice(0, 5) : '';
      return res.status(409).json({
        success: false,
        message: `Khung giờ ${conflictStart}${conflictEnd ? ' - ' + conflictEnd : ''} ngày ${appointment_date} đã có người đặt lịch xem phòng này. Vui lòng chọn khung giờ khác!`,
      });
    }

    // 5. Tạo cuộc hẹn
    const appointment = await Appointment.create(
      {
        student_id: studentId,
        landlord_id: room.landlord_id,
        room_id: room.id,
        appointment_date,
        start_time: reqStartTime,
        end_time: reqEndTime,
        student_note: student_note || null,
        status: 'PENDING',
      },
      { transaction }
    );

    await transaction.commit();

    createNotification({
      userId: room.landlord_id,
      title: 'Yêu cầu xem phòng mới',
      body: `Có sinh viên đặt lịch xem phòng "${room.title}" vào ${appointment_date} lúc ${start_time}.`,
      type: 'APPOINTMENT',
      referenceId: appointment.id,
    });

    return res.status(201).json({
      success: true,
      message: 'Đặt lịch xem phòng thành công! Đang chờ chủ trọ xác nhận.',
      data: appointment,
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error('❌ [createAppointment Error]:', error);
    next(error);
  }
};

/**
 * GET /api/student/appointments
 * Lấy danh sách lịch hẹn của sinh viên
 * Query: status, page, limit
 */
const getMyAppointments = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { status, page = 1, limit = 10 } = req.query;

    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const offset = (pageNum - 1) * limitNum;

    const where = { student_id: studentId };
    if (status) {
      where.status = status;
    }

    const { count, rows: appointments } = await Appointment.findAndCountAll({
      where,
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
          as: 'landlord',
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
        cancellation_reason: plain.cancellation_reason,
        created_at: plain.created_at,
        room: plain.room
          ? {
              id: plain.room.id,
              title: plain.room.title,
              price: plain.room.price,
              room_status: plain.room.room_status,
              address: `${plain.room.street_address}, ${plain.room.ward}, ${plain.room.district}, ${plain.room.province}`,
              thumbnail_url: coverImg ? resolveImageUrl(coverImg.image_url) : null,
            }
          : null,
        landlord: plain.landlord,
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
    console.error('❌ [getMyAppointments Error]:', error);
    next(error);
  }
};

/**
 * GET /api/student/appointments/:id
 * Chi tiết lịch hẹn
 */
const getAppointmentDetail = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { id } = req.params;

    const appointment = await Appointment.findOne({
      where: { id, student_id: studentId },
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
          as: 'landlord',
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
              room_status: plain.room.room_status,
              address: `${plain.room.street_address}, ${plain.room.ward}, ${plain.room.district}, ${plain.room.province}`,
              thumbnail_url: coverImg ? resolveImageUrl(coverImg.image_url) : null,
            }
          : null,
        landlord: plain.landlord,
      },
    });
  } catch (error) {
    console.error('❌ [getAppointmentDetail Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/student/appointments/:id/cancel
 * Sinh viên hủy lịch hẹn
 * Body: { cancellation_reason }
 */
const cancelAppointment = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { id } = req.params;
    const { cancellation_reason } = req.body || {};

    const appointment = await Appointment.findOne({
      where: { id, student_id: studentId },
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: 'Lịch hẹn không tồn tại hoặc bạn không có quyền hủy',
      });
    }

    if (['COMPLETED', 'CANCELLED', 'REJECTED'].includes(appointment.status)) {
      return res.status(400).json({
        success: false,
        message: `Không thể hủy lịch hẹn đã ở trạng thái ${appointment.status}`,
      });
    }

    appointment.status = 'CANCELLED';
    appointment.cancellation_reason = cancellation_reason || 'Sinh viên hủy lịch hẹn';
    await appointment.save();

    createNotification({
      userId: appointment.landlord_id,
      title: 'Sinh viên đã hủy lịch hẹn',
      body: `Lịch hẹn ngày ${appointment.appointment_date} lúc ${appointment.start_time} đã bị hủy.`,
      type: 'APPOINTMENT',
      referenceId: appointment.id,
    });

    return res.json({
      success: true,
      message: 'Hủy lịch hẹn thành công',
      data: {
        id: appointment.id,
        status: appointment.status,
        cancellation_reason: appointment.cancellation_reason,
      },
    });
  } catch (error) {
    console.error('❌ [cancelAppointment Error]:', error);
    next(error);
  }
};

/**
 * GET /api/student/appointments/check/:roomId
 * Kiểm tra xem sinh viên hiện tại đã đặt lịch xem phòng này chưa (ở trạng thái PENDING hoặc CONFIRMED)
 */
const checkStudentRoomAppointment = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { roomId } = req.params;

    const appointment = await Appointment.findOne({
      where: {
        room_id: roomId,
        student_id: studentId,
        status: {
          [Op.in]: ['PENDING', 'CONFIRMED'],
        },
      },
      attributes: ['id', 'appointment_date', 'start_time', 'end_time', 'status'],
    });

    return res.json({
      success: true,
      has_booked: !!appointment,
      appointment: appointment || null,
    });
  } catch (error) {
    console.error('❌ [checkStudentRoomAppointment Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/student/appointments/:id/reschedule
 * Sinh viên đổi ngày/giờ lịch hẹn xem phòng
 */
const rescheduleAppointment = async (req, res, next) => {
  const { appointment_date, start_time, end_time, student_note, landlord_note } = req.body || {};
  const slot = parseAndValidateSlot(appointment_date, start_time, end_time);
  if (slot.error) {
    return res.status(400).json({ success: false, message: slot.error });
  }
  const { reqStartTime, reqEndTime } = slot;

  const transaction = await sequelize.transaction();
  try {
    const isLandlord = req.user.role === 'LANDLORD';
    const { id } = req.params;

    const appointment = await Appointment.findOne({
      where: isLandlord ? { id, landlord_id: req.user.id } : { id, student_id: req.user.id },
      transaction,
    });
    if (!appointment) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Lịch hẹn không tồn tại hoặc bạn không có quyền thay đổi',
      });
    }
    if (!['PENDING', 'CONFIRMED'].includes(appointment.status)) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: `Không thể đổi lịch hẹn đã ở trạng thái ${appointment.status}`,
      });
    }

    await Room.findByPk(appointment.room_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    const conflict = await Appointment.findOne({
      where: {
        room_id: appointment.room_id,
        appointment_date,
        status: { [Op.in]: ['PENDING', 'CONFIRMED'] },
        id: { [Op.ne]: appointment.id },
        [Op.and]: [
          { start_time: { [Op.lt]: reqEndTime } },
          {
            [Op.or]: [
              { end_time: { [Op.gt]: reqStartTime } },
              { end_time: null, start_time: reqStartTime },
            ],
          },
        ],
      },
      transaction,
    });
    if (conflict) {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: 'Khung giờ này đã có người đặt, vui lòng chọn khung giờ khác',
      });
    }

    appointment.appointment_date = appointment_date;
    appointment.start_time = reqStartTime;
    appointment.end_time = reqEndTime;
    if (!isLandlord && student_note !== undefined) appointment.student_note = student_note;
    appointment.status = isLandlord ? 'CONFIRMED' : 'PENDING';
    await appointment.save({ transaction });
    await transaction.commit();

    const noteSuffix = isLandlord && landlord_note ? ` Ghi chú: ${String(landlord_note).trim()}` : '';
    createNotification({
      userId: isLandlord ? appointment.student_id : appointment.landlord_id,
      title: isLandlord ? 'Chủ trọ đã đổi lịch hẹn' : 'Yêu cầu đổi lịch hẹn',
      body: isLandlord
        ? `Chủ trọ đã đổi lịch xem phòng sang ${appointment_date} lúc ${reqStartTime.slice(0, 5)}.${noteSuffix}`
        : `Sinh viên đã đổi lịch xem phòng sang ${appointment_date} lúc ${reqStartTime.slice(0, 5)}.`,
      type: 'APPOINTMENT',
      referenceId: appointment.id,
    });

    return res.json({
      success: true,
      message: isLandlord
        ? 'Đổi lịch hẹn thành công!'
        : 'Đổi lịch hẹn thành công! Đang chờ chủ trọ xác nhận lại.',
      data: {
        id: appointment.id,
        appointment_date: appointment.appointment_date,
        start_time: appointment.start_time,
        end_time: appointment.end_time,
        status: appointment.status,
      },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error('❌ [rescheduleAppointment Error]:', error);
    next(error);
  }
};

module.exports = {
  getOccupiedSlots,
  checkStudentRoomAppointment,
  createAppointment,
  getMyAppointments,
  getAppointmentDetail,
  cancelAppointment,
  rescheduleAppointment,
  parseAndValidateSlot,
};
