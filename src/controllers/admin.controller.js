const { Op, fn, col, literal } = require('sequelize');
const {
  User,
  Room,
  RoomImage,
  LandlordUser,
  StudentUser,
  Report,
  Appointment,
  RoomTenant,
  RoommatePost,
  Review,
  RefreshToken,
} = require('../models');
const { sequelize } = require('../config/database');

// 1. Dashboard stats
exports.getStats = async (req, res, next) => {
  try {
    const range = req.query.range || '7d';
    const now = new Date();
    let since = null;
    if (range === '7d') since = new Date(now.getTime() - 7 * 86400000);
    else if (range === '30d') since = new Date(now.getTime() - 30 * 86400000);
    else if (range === 'month') since = new Date(now.getFullYear(), now.getMonth(), 1);

    const dateFilter = since ? { created_at: { [Op.gte]: since } } : {};

    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      newUsers,
      studentUsers,
      landlordUsers,
      totalRooms,
      pendingRooms,
      approvedRooms,
      rejectedRooms,
      newRooms,
      availableRooms,
      rentedRooms,
      hiddenRooms,
      pendingLandlordEkyc,
      pendingStudentEkyc,
      totalReports,
      pendingReports,
      newReports,
      totalAppointments,
      completedAppointments,
      activeTenants,
      activeRoommates,
      reviewStats,
      topDistrictsRaw,
      topRoomsRaw,
      recentUsers,
      recentRooms,
      recentTenants,
      recentReviews,
      recentReports,
    ] = await Promise.all([
      User.count(),
      User.count({ where: { status: 'ACTIVE' } }),
      User.count({ where: { status: 'SUSPENDED' } }),
      User.count({ where: dateFilter }),
      User.count({ where: { role: 'STUDENT' } }),
      User.count({ where: { role: 'LANDLORD' } }),
      Room.count(),
      Room.count({ where: { approval_status: 'PENDING' } }),
      Room.count({ where: { approval_status: 'APPROVED' } }),
      Room.count({ where: { approval_status: 'REJECTED' } }),
      Room.count({ where: dateFilter }),
      Room.count({ where: { room_status: 'AVAILABLE' } }),
      Room.count({ where: { room_status: 'RENTED' } }),
      Room.count({ where: { room_status: 'HIDDEN' } }),
      LandlordUser.count({
        where: { identity_card_front: { [Op.ne]: null } },
        include: [{ model: User, as: 'user', where: { status: 'INACTIVE' }, required: true }],
      }),
      StudentUser.count({
        where: {
          student_card_image: { [Op.ne]: null },
          [Op.or]: [{ is_edu_verified: false }, { is_edu_verified: null }],
        },
      }),
      Report.count(),
      Report.count({ where: { status: { [Op.in]: ['PENDING', 'INVESTIGATING'] } } }),
      Report.count({ where: dateFilter }),
      Appointment.count({ where: dateFilter }),
      Appointment.count({ where: { ...dateFilter, status: 'COMPLETED' } }),
      RoomTenant.count({ where: { status: 'ACTIVE' } }),
      RoommatePost.count({ where: { status: 'ACTIVE' } }),
      Review.findOne({
        attributes: [
          [fn('COUNT', col('id')), 'total'],
          [fn('AVG', col('rating')), 'avgRating'],
        ],
        raw: true,
      }),
      Room.findAll({
        attributes: ['district', [fn('COUNT', col('id')), 'count']],
        where: { district: { [Op.ne]: null } },
        group: ['district'],
        order: [[literal('count'), 'DESC']],
        limit: 5,
        raw: true,
      }),
      Room.findAll({
        attributes: [
          'id',
          'title',
          'district',
          'price',
          'room_status',
          'approval_status',
          [literal('(SELECT COUNT(*) FROM appointments WHERE appointments.room_id = "Room".id)'), 'appointmentCount'],
        ],
        order: [[literal('"appointmentCount"'), 'DESC'], ['created_at', 'DESC']],
        limit: 5,
        raw: true,
      }),
      User.findAll({ attributes: ['id', 'full_name', 'role', 'created_at'], order: [['created_at', 'DESC']], limit: 3, raw: true }),
      Room.findAll({ attributes: ['id', 'title', 'district', 'created_at'], order: [['created_at', 'DESC']], limit: 3, raw: true }),
      RoomTenant.findAll({ attributes: ['id', 'room_id', 'rented_at'], order: [['rented_at', 'DESC']], limit: 2, raw: true }),
      Review.findAll({ attributes: ['id', 'rating', 'created_at'], order: [['created_at', 'DESC']], limit: 2, raw: true }),
      Report.findAll({ attributes: ['id', 'reason', 'created_at'], order: [['created_at', 'DESC']], limit: 2, raw: true }),
    ]);

    // Build 7-day or 14-day trend
    const trendDays = range === '30d' ? 14 : 7;
    const trendStart = new Date(now.getTime() - (trendDays - 1) * 86400000);
    trendStart.setHours(0, 0, 0, 0);

    const [uTrend, rTrend, aTrend] = await Promise.all([
      sequelize.query(
        `SELECT TO_CHAR(created_at, 'YYYY-MM-DD') AS d, COUNT(*)::int AS c FROM users WHERE created_at >= :s GROUP BY d`,
        { replacements: { s: trendStart }, type: sequelize.QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT TO_CHAR(created_at, 'YYYY-MM-DD') AS d, COUNT(*)::int AS c FROM rooms WHERE created_at >= :s GROUP BY d`,
        { replacements: { s: trendStart }, type: sequelize.QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT TO_CHAR(created_at, 'YYYY-MM-DD') AS d, COUNT(*)::int AS c FROM appointments WHERE created_at >= :s GROUP BY d`,
        { replacements: { s: trendStart }, type: sequelize.QueryTypes.SELECT }
      ),
    ]);

    const toMap = (rows) => Object.fromEntries(rows.map((r) => [r.d, r.c]));
    const uMap = toMap(uTrend);
    const rMap = toMap(rTrend);
    const aMap = toMap(aTrend);

    const trend = [];
    for (let i = 0; i < trendDays; i++) {
      const d = new Date(trendStart.getTime() + i * 86400000);
      const key = d.toISOString().slice(0, 10);
      trend.push({
        date: `${d.getDate()}/${d.getMonth() + 1}`,
        users: uMap[key] || 0,
        rooms: rMap[key] || 0,
        appointments: aMap[key] || 0,
      });
    }

    const recentActivity = [
      ...recentUsers.map((u) => ({ type: 'user', text: `${u.full_name} (${u.role}) vừa đăng ký`, time: u.created_at })),
      ...recentRooms.map((r) => ({ type: 'room', text: `Phòng mới: ${r.title} (${r.district || 'TP.HCM'})`, time: r.created_at })),
      ...recentTenants.map((t) => ({ type: 'tenant', text: `Chốt thuê phòng #${t.room_id} thành công`, time: t.rented_at })),
      ...recentReviews.map((rv) => ({ type: 'review', text: `Đánh giá mới: ${rv.rating} ★`, time: rv.created_at })),
      ...recentReports.map((rp) => ({ type: 'report', text: `Báo cáo mới: ${rp.reason || 'Vi phạm'}`, time: rp.created_at })),
    ]
      .sort((a, b) => new Date(b.time) - new Date(a.time))
      .slice(0, 8);

    res.json({
      success: true,
      data: {
        users: { total: totalUsers, active: activeUsers, suspended: suspendedUsers, newCount: newUsers },
        rooms: { total: totalRooms, pending: pendingRooms, approved: approvedRooms, rejected: rejectedRooms, newCount: newRooms },
        ekyc: { pendingLandlords: pendingLandlordEkyc, pendingStudents: pendingStudentEkyc },
        reports: { total: totalReports, pending: pendingReports, newCount: newReports },
        operations: {
          appointments: {
            total: totalAppointments,
            completed: completedAppointments,
            rate: totalAppointments ? Math.round((completedAppointments / totalAppointments) * 100) : 0,
          },
          tenants: {
            active: activeTenants,
            occupancyRate: totalRooms ? Math.round((rentedRooms / totalRooms) * 100) : 0,
          },
          roommates: { active: activeRoommates },
          reviews: {
            total: Number(reviewStats?.total || 0),
            avgRating: reviewStats?.avgRating ? Number(Number(reviewStats.avgRating).toFixed(1)) : 0,
          },
        },
        charts: {
          trend,
          roomStatus: { AVAILABLE: availableRooms, RENTED: rentedRooms, PENDING: pendingRooms, HIDDEN: hiddenRooms },
          topDistricts: topDistrictsRaw.map((d) => ({ name: d.district, count: Number(d.count) })),
          userRoles: { STUDENT: studentUsers, LANDLORD: landlordUsers },
        },
        recentActivity,
        topRooms: topRoomsRaw.map((r) => ({ ...r, appointmentCount: Number(r.appointmentCount || 0) })),
      },
    });
  } catch (err) {
    next(err);
  }
};

// 2. Rooms moderation
exports.getRooms = async (req, res, next) => {
  try {
    const { status, search, page = 1, limit = 20 } = req.query;
    const where = {};
    if (status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
      where.approval_status = status;
    }
    if (search) {
      where[Op.or] = [
        { title: { [Op.iLike]: `%${search}%` } },
        { address_detail: { [Op.iLike]: `%${search}%` } },
        { district: { [Op.iLike]: `%${search}%` } },
      ];
    }

    const offset = (Number(page) - 1) * Number(limit);
    const { count, rows } = await Room.findAndCountAll({
      where,
      include: [
        {
          model: RoomImage,
          as: 'images',
          attributes: ['id', 'image_url', 'is_cover', 'display_order', 'created_at'],
        },
        {
          model: User,
          as: 'landlord',
          attributes: ['id', 'full_name', 'email', 'phone_number', 'status'],
        },
      ],
      order: [['created_at', 'DESC']],
      limit: Number(limit),
      offset,
      distinct: true,
    });

    res.json({
      success: true,
      data: rows,
      pagination: { total: count, page: Number(page), limit: Number(limit) },
    });
  } catch (err) {
    next(err);
  }
};

exports.approveRoom = async (req, res, next) => {
  try {
    const room = await Room.findByPk(req.params.id);
    if (!room) return res.status(404).json({ success: false, message: 'Không tìm thấy phòng' });

    await room.update({ approval_status: 'APPROVED' });
    res.json({ success: true, message: 'Đã duyệt tin đăng', data: room });
  } catch (err) {
    next(err);
  }
};

exports.rejectRoom = async (req, res, next) => {
  try {
    const room = await Room.findByPk(req.params.id);
    if (!room) return res.status(404).json({ success: false, message: 'Không tìm thấy phòng' });

    await room.update({ approval_status: 'REJECTED' });
    res.json({ success: true, message: 'Đã từ chối tin đăng', data: room });
  } catch (err) {
    next(err);
  }
};

// 3. eKYC moderation
exports.getEkycList = async (req, res, next) => {
  try {
    const { status = 'pending' } = req.query;

    const landlordUserWhere = status === 'pending' ? { status: 'INACTIVE' } : {};
    const landlords = await LandlordUser.findAll({
      where: { identity_card_front: { [Op.ne]: null } },
      include: [
        {
          model: User,
          as: 'user',
          where: landlordUserWhere,
          attributes: ['id', 'full_name', 'email', 'phone_number', 'status', 'created_at'],
          required: true,
        },
      ],
      order: [['updated_at', 'DESC']],
    });

    const studentWhere = {
      student_card_image: { [Op.ne]: null },
      ...(status === 'pending'
        ? { [Op.or]: [{ is_edu_verified: false }, { is_edu_verified: null }] }
        : {}),
    };
    const students = await StudentUser.findAll({
      where: studentWhere,
      include: [
        {
          model: User,
          as: 'user',
          attributes: ['id', 'full_name', 'email', 'phone_number', 'status', 'created_at'],
          required: true,
        },
      ],
    });

    res.json({ success: true, data: { landlords, students } });
  } catch (err) {
    next(err);
  }
};

exports.approveLandlordEkyc = async (req, res, next) => {
  try {
    const user = await User.findOne({ where: { id: req.params.userId, role: 'LANDLORD' } });
    if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy chủ trọ' });

    await user.update({ status: 'ACTIVE' });
    res.json({ success: true, message: 'Đã duyệt eKYC chủ trọ' });
  } catch (err) {
    next(err);
  }
};

exports.rejectLandlordEkyc = async (req, res, next) => {
  try {
    const profile = await LandlordUser.findOne({ where: { user_id: req.params.userId } });
    if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ chủ trọ' });

    await profile.update({
      identity_card_front: null,
      identity_card_back: null,
      identity_card_number: null,
    });
    res.json({ success: true, message: 'Đã từ chối eKYC chủ trọ' });
  } catch (err) {
    next(err);
  }
};

exports.approveStudentEkyc = async (req, res, next) => {
  try {
    const profile = await StudentUser.findOne({ where: { user_id: req.params.userId } });
    if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ sinh viên' });

    await profile.update({ is_edu_verified: true });
    res.json({ success: true, message: 'Đã duyệt eKYC sinh viên (Cọc 0đ)' });
  } catch (err) {
    next(err);
  }
};

exports.rejectStudentEkyc = async (req, res, next) => {
  try {
    const profile = await StudentUser.findOne({ where: { user_id: req.params.userId } });
    if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ sinh viên' });

    await profile.update({ is_edu_verified: false, student_card_image: null });
    res.json({ success: true, message: 'Đã từ chối eKYC sinh viên' });
  } catch (err) {
    next(err);
  }
};

// 4. Users management
exports.getUsers = async (req, res, next) => {
  try {
    const { role, status, search, page = 1, limit = 20 } = req.query;
    const where = {};
    if (role && ['STUDENT', 'LANDLORD', 'ADMIN'].includes(role)) where.role = role;
    if (status && ['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DELETED'].includes(status)) where.status = status;
    if (search) {
      where[Op.or] = [
        { full_name: { [Op.iLike]: `%${search}%` } },
        { email: { [Op.iLike]: `%${search}%` } },
        { phone_number: { [Op.iLike]: `%${search}%` } },
      ];
    }

    const offset = (Number(page) - 1) * Number(limit);
    const { count, rows } = await User.findAndCountAll({
      where,
      attributes: ['id', 'full_name', 'email', 'phone_number', 'role', 'status', 'created_at'],
      order: [['created_at', 'DESC']],
      limit: Number(limit),
      offset,
    });

    res.json({
      success: true,
      data: rows,
      pagination: { total: count, page: Number(page), limit: Number(limit) },
    });
  } catch (err) {
    next(err);
  }
};

exports.updateUserStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['ACTIVE', 'INACTIVE', 'SUSPENDED'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Trạng thái không hợp lệ' });
    }
    if (Number(req.params.id) === Number(req.userId)) {
      return res.status(400).json({ success: false, message: 'Không thể tự thay đổi trạng thái của chính mình' });
    }

    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng' });

    const patch = { status };
    if (status === 'SUSPENDED') {
      patch.token_version = (user.token_version || 0) + 1;
    }
    await user.update(patch);
    if (status === 'SUSPENDED') {
      await RefreshToken.update({ is_revoked: true }, { where: { user_id: user.id } });
    }
    res.json({ success: true, message: `Đã cập nhật trạng thái thành ${status}`, data: user });
  } catch (err) {
    next(err);
  }
};

// 5. Reports management
exports.getReports = async (req, res, next) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const where = {};
    if (status && ['PENDING', 'INVESTIGATING', 'RESOLVED', 'DISMISSED'].includes(status)) {
      where.status = status;
    }

    const offset = (Number(page) - 1) * Number(limit);
    const { count, rows } = await Report.findAndCountAll({
      where,
      include: [
        {
          model: User,
          as: 'reporter',
          attributes: ['id', 'full_name', 'email', 'role'],
        },
      ],
      order: [['created_at', 'DESC']],
      limit: Number(limit),
      offset,
    });

    res.json({
      success: true,
      data: rows,
      pagination: { total: count, page: Number(page), limit: Number(limit) },
    });
  } catch (err) {
    next(err);
  }
};

exports.updateReportStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['PENDING', 'INVESTIGATING', 'RESOLVED', 'DISMISSED'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Trạng thái báo cáo không hợp lệ' });
    }

    const report = await Report.findByPk(req.params.id);
    if (!report) return res.status(404).json({ success: false, message: 'Không tìm thấy báo cáo' });

    await report.update({ status });
    res.json({ success: true, message: 'Đã cập nhật trạng thái báo cáo', data: report });
  } catch (err) {
    next(err);
  }
};
