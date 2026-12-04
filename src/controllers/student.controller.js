const { Room, RoomImage, Amenity, User, SavedRoom, StudentUser, StudentPreference, University } = require('../models');
const { sequelize } = require('../config/database');
const { formatRoomForApp } = require('./room.controller');
const { invalidateUserRecommendationCache } = require('../services/recommendation.service');

/**
 * GET /api/student/saved-rooms
 * Lấy danh sách các phòng trọ mà sinh viên đã lưu
 */
const getSavedRooms = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { page = 1, limit = 10 } = req.query;

    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const offset = (pageNum - 1) * limitNum;

    const { count, rows: savedRecords } = await SavedRoom.findAndCountAll({
      where: { student_id: studentId },
      include: [
        {
          model: Room,
          as: 'room',
          include: [
            {
              model: RoomImage,
              as: 'images',
              attributes: ['id', 'image_url', 'is_cover', 'display_order'],
            },
            {
              model: Amenity,
              as: 'amenities',
              attributes: ['id', 'name'],
              through: { attributes: [] },
            },
            {
              model: User,
              as: 'landlord',
              attributes: ['id', 'full_name', 'avatar_url', 'phone_number'],
            },
          ],
        },
      ],
      order: [['created_at', 'DESC']],
      limit: limitNum,
      offset,
      distinct: true,
    });

    const data = savedRecords
      .filter(record => record.room)
      .map(record => {
        const roomData = formatRoomForApp(record.room);
        return {
          saved_id: record.id,
          saved_at: record.created_at,
          ...roomData,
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
    console.error('❌ [getSavedRooms Error]:', error);
    next(error);
  }
};

/**
 * POST /api/student/saved-rooms/:roomId
 * Lưu phòng trọ vào danh sách yêu thích
 */
const saveRoom = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { roomId } = req.params;

    // Kiểm tra phòng có tồn tại không
    const room = await Room.findByPk(roomId);
    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Phòng trọ không tồn tại',
      });
    }

    // Kiểm tra đã lưu trước đó chưa
    const existing = await SavedRoom.findOne({
      where: {
        student_id: studentId,
        room_id: roomId,
      },
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'Bạn đã lưu phòng trọ này trước đó',
      });
    }

    const saved = await SavedRoom.create({
      student_id: studentId,
      room_id: roomId,
    });

    return res.status(201).json({
      success: true,
      message: 'Lưu phòng trọ thành công',
      data: saved,
    });
  } catch (error) {
    console.error('❌ [saveRoom Error]:', error);
    next(error);
  }
};

/**
 * DELETE /api/student/saved-rooms/:roomId
 * Bỏ lưu phòng trọ
 */
const removeSavedRoom = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { roomId } = req.params;

    const saved = await SavedRoom.findOne({
      where: {
        student_id: studentId,
        room_id: roomId,
      },
    });

    if (!saved) {
      return res.status(404).json({
        success: false,
        message: 'Phòng trọ này chưa được lưu trong danh sách của bạn',
      });
    }

    await saved.destroy();

    return res.json({
      success: true,
      message: 'Đã xóa phòng trọ khỏi danh sách đã lưu',
    });
  } catch (error) {
    console.error('❌ [removeSavedRoom Error]:', error);
    next(error);
  }
};

/**
 * GET /api/student/saved-rooms/check/:roomId
 * Kiểm tra xem phòng này đã được sinh viên lưu hay chưa
 */
const checkIsSaved = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { roomId } = req.params;

    const saved = await SavedRoom.findOne({
      where: {
        student_id: studentId,
        room_id: roomId,
      },
    });

    return res.json({
      success: true,
      is_saved: !!saved,
    });
  } catch (error) {
    console.error('❌ [checkIsSaved Error]:', error);
    next(error);
  }
};

/**
 * GET /api/student/preferences
 * Lấy cấu hình nhu cầu tìm trọ & ở ghép của sinh viên
 */
const getPreferences = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const [preference, studentProfile] = await Promise.all([
      StudentPreference.findOne({ where: { user_id: studentId } }),
      StudentUser.findOne({
        where: { user_id: studentId },
        include: [{ model: University, as: 'university', required: false }],
      }),
    ]);

    return res.json({
      success: true,
      data: {
        university_id: studentProfile ? studentProfile.university_id : null,
        university: studentProfile ? studentProfile.university || null : null,
        budget_min: preference && preference.budget_min !== null ? Number(preference.budget_min) : null,
        budget_max: preference && preference.budget_max !== null ? Number(preference.budget_max) : null,
        preferred_districts: preference ? preference.preferred_districts || [] : [],
        preferred_room_types: preference ? preference.preferred_room_types || [] : [],
        desired_amenities: preference ? preference.desired_amenities || [] : [],
        max_distance_km: preference ? Number(preference.max_distance_km) : 5.0,
        need_roommate: preference ? Boolean(preference.need_roommate) : false,
        preferred_roommate_gender: preference ? preference.preferred_roommate_gender : 'ANY',
        sleep_schedule: preference ? preference.sleep_schedule : null,
        smoking: preference ? Boolean(preference.smoking) : false,
        pets: preference ? Boolean(preference.pets) : false,
      },
    });
  } catch (error) {
    console.error('❌ [getPreferences Error]:', error);
    next(error);
  }
};

/**
 * PUT /api/student/preferences
 * Cập nhật nhu cầu tìm trọ & trường học, đồng thời xóa cache đề xuất AI
 */
const updatePreferences = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const studentId = req.user.id;
    const {
      university_id,
      budget_min,
      budget_max,
      preferred_districts,
      preferred_room_types,
      desired_amenities,
      max_distance_km,
      need_roommate,
      preferred_roommate_gender,
      sleep_schedule,
      smoking,
      pets,
    } = req.body;

    if (university_id !== undefined) {
      if (university_id !== null) {
        const uni = await University.findByPk(university_id, { transaction });
        if (!uni) {
          await transaction.rollback();
          return res.status(404).json({
            success: false,
            message: 'Không tìm thấy trường đại học đã chọn',
          });
        }
      }
      const [studentProfile] = await StudentUser.findOrCreate({
        where: { user_id: studentId },
        defaults: { user_id: studentId, university_id },
        transaction,
      });
      if (studentProfile.university_id !== university_id) {
        studentProfile.university_id = university_id;
        await studentProfile.save({ transaction });
      }
    }

    const prefUpdates = {};
    if (budget_min !== undefined) prefUpdates.budget_min = budget_min;
    if (budget_max !== undefined) prefUpdates.budget_max = budget_max;
    if (preferred_districts !== undefined) prefUpdates.preferred_districts = preferred_districts;
    if (preferred_room_types !== undefined) prefUpdates.preferred_room_types = preferred_room_types;
    if (desired_amenities !== undefined) prefUpdates.desired_amenities = desired_amenities;
    if (max_distance_km !== undefined) prefUpdates.max_distance_km = max_distance_km;
    if (need_roommate !== undefined) prefUpdates.need_roommate = Boolean(need_roommate);
    if (preferred_roommate_gender !== undefined) prefUpdates.preferred_roommate_gender = preferred_roommate_gender;
    if (sleep_schedule !== undefined) prefUpdates.sleep_schedule = sleep_schedule;
    if (smoking !== undefined) prefUpdates.smoking = Boolean(smoking);
    if (pets !== undefined) prefUpdates.pets = Boolean(pets);

    const [preference] = await StudentPreference.findOrCreate({
      where: { user_id: studentId },
      defaults: { user_id: studentId, ...prefUpdates },
      transaction,
    });

    if (Object.keys(prefUpdates).length > 0) {
      await preference.update(prefUpdates, { transaction });
    }

    await transaction.commit();
    invalidateUserRecommendationCache(studentId);

    const studentProfile = await StudentUser.findOne({
      where: { user_id: studentId },
      include: [{ model: University, as: 'university', required: false }],
    });

    return res.json({
      success: true,
      message: 'Cập nhật nhu cầu tìm phòng thành công',
      data: {
        university_id: studentProfile ? studentProfile.university_id : null,
        university: studentProfile ? studentProfile.university || null : null,
        budget_min: preference.budget_min !== null ? Number(preference.budget_min) : null,
        budget_max: preference.budget_max !== null ? Number(preference.budget_max) : null,
        preferred_districts: preference.preferred_districts || [],
        preferred_room_types: preference.preferred_room_types || [],
        desired_amenities: preference.desired_amenities || [],
        max_distance_km: Number(preference.max_distance_km),
        need_roommate: Boolean(preference.need_roommate),
        preferred_roommate_gender: preference.preferred_roommate_gender,
        sleep_schedule: preference.sleep_schedule,
        smoking: Boolean(preference.smoking),
        pets: Boolean(preference.pets),
      },
    });
  } catch (error) {
    await transaction.rollback();
    console.error('❌ [updatePreferences Error]:', error);
    next(error);
  }
};

module.exports = {
  getSavedRooms,
  saveRoom,
  removeSavedRoom,
  checkIsSaved,
  getPreferences,
  updatePreferences,
};
