const { RoommatePost, Room, User, StudentPreference } = require('../models');
const { sequelize } = require('../config/database');

const formatPost = (post) => {
  if (!post) return null;
  const plain = post.toJSON ? post.toJSON() : post;
  return {
    id: Number(plain.id),
    room_id: plain.room_id != null ? Number(plain.room_id) : -1,
    author_id: Number(plain.author_id),
    title: plain.title,
    description: plain.description || '',
    needed_count: Number(plain.needed_count) || 1,
    price_per_person: Math.round(Number(plain.price_per_person ?? plain.budget_max) || 0),
    gender_preference: plain.gender_preference || 'ANY',
    lifestyle_tags: Array.isArray(plain.lifestyle_tags) ? plain.lifestyle_tags : [],
    move_in_date: plain.move_in_date || '',
    interested_count: Number(plain.interested_count) || 0,
    status: plain.status === 'CLOSED' ? 'CLOSED' : 'ACTIVE',
    created_at: plain.created_at,
    ...(plain.author && {
      author: {
        id: Number(plain.author.id),
        full_name: plain.author.full_name,
        avatar_url: plain.author.avatar_url || null,
      },
    }),
    ...(plain.room && {
      room: {
        id: Number(plain.room.id),
        title: plain.room.title,
        district: plain.room.district,
        province: plain.room.province,
        price: Math.round(Number(plain.room.price) || 0),
      },
    }),
  };
};

/**
 * GET /api/student/roommate-posts
 * Bảng tin chung các bài tìm bạn ở ghép đang ACTIVE
 */
const listActiveRoommatePosts = async (req, res, next) => {
  try {
    const posts = await RoommatePost.findAll({
      where: { status: 'ACTIVE' },
      include: [
        { model: User, as: 'author', attributes: ['id', 'full_name', 'avatar_url'] },
        { model: Room, as: 'room', attributes: ['id', 'title', 'district', 'province', 'price'] },
      ],
      order: [['created_at', 'DESC']],
      limit: 50,
    });
    return res.json({
      success: true,
      data: posts.map(formatPost),
    });
  } catch (error) {
    console.error('❌ [listActiveRoommatePosts Error]:', error);
    next(error);
  }
};

/**
 * GET /api/student/roommate-posts/by-room/:roomId
 * Lấy bài đăng ACTIVE hiện tại của sinh viên cho một phòng cụ thể
 */
const getMyRoommatePostByRoom = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const roomId = Number(req.params.roomId);

    const post = await RoommatePost.findOne({
      where: {
        author_id: studentId,
        room_id: roomId,
        status: 'ACTIVE',
      },
      order: [['created_at', 'DESC']],
    });

    return res.json({
      success: true,
      data: formatPost(post),
    });
  } catch (error) {
    console.error('❌ [getMyRoommatePostByRoom Error]:', error);
    next(error);
  }
};

/**
 * POST /api/student/roommate-posts
 * Tạo bài đăng tìm bạn ở ghép mới (tối đa 1 tin ACTIVE mỗi phòng) và bật cờ need_roommate = true
 */
const createRoommatePost = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const studentId = req.user.id;
    const {
      room_id,
      title,
      description,
      needed_count = 1,
      price_per_person,
      gender_preference = 'ANY',
      lifestyle_tags = [],
      move_in_date = null,
    } = req.body || {};

    const roomId = Number(room_id);
    if (!Number.isInteger(roomId) || roomId <= 0) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'room_id không hợp lệ' });
    }

    const room = await Room.findByPk(roomId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!room) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Phòng trọ không tồn tại' });
    }

    const existingActive = await RoommatePost.findOne({
      where: { room_id: roomId, status: 'ACTIVE' },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (existingActive) {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: 'Phòng này đã có một tin tìm bạn ở ghép đang hoạt động.',
      });
    }

    const priceNum = Number(price_per_person);
    const post = await RoommatePost.create(
      {
        author_id: studentId,
        room_id: roomId,
        title: String(title || 'Tìm bạn ở ghép').trim(),
        description: String(description || 'Tìm bạn ở ghép chia đều chi phí.').trim(),
        needed_count: Math.max(1, Math.min(4, Number(needed_count) || 1)),
        price_per_person: priceNum,
        budget_max: priceNum,
        gender_preference: ['MALE', 'FEMALE', 'ANY'].includes(gender_preference) ? gender_preference : 'ANY',
        lifestyle_tags: Array.isArray(lifestyle_tags) ? lifestyle_tags.map(String) : [],
        move_in_date: move_in_date || null,
        status: 'ACTIVE',
      },
      { transaction }
    );

    // Đồng bộ cờ đang tìm bạn ở ghép (isLookingForRoommate -> StudentPreference.need_roommate)
    const [pref] = await StudentPreference.findOrCreate({
      where: { user_id: studentId },
      defaults: { user_id: studentId, need_roommate: true },
      transaction,
    });
    if (!pref.need_roommate) {
      pref.need_roommate = true;
      await pref.save({ transaction });
    }

    await transaction.commit();

    return res.status(201).json({
      success: true,
      message: 'Đăng tin tìm bạn ở ghép thành công!',
      data: formatPost(post),
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error('❌ [createRoommatePost Error]:', error);
    next(error);
  }
};

/**
 * PUT /api/student/roommate-posts/:id
 * Chỉnh sửa bài đăng tìm bạn ở ghép của chính sinh viên
 */
const updateRoommatePost = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const postId = Number(req.params.id);

    const post = await RoommatePost.findOne({
      where: { id: postId, author_id: studentId },
    });
    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài đăng hoặc bạn không có quyền chỉnh sửa',
      });
    }

    const {
      title,
      description,
      needed_count,
      price_per_person,
      gender_preference,
      lifestyle_tags,
      move_in_date,
    } = req.body || {};

    if (title !== undefined) post.title = String(title).trim();
    if (description !== undefined) post.description = String(description).trim();
    if (needed_count !== undefined) post.needed_count = Math.max(1, Math.min(4, Number(needed_count) || 1));
    if (price_per_person !== undefined) {
      const priceNum = Number(price_per_person);
      post.price_per_person = priceNum;
      post.budget_max = priceNum;
    }
    if (gender_preference !== undefined && ['MALE', 'FEMALE', 'ANY'].includes(gender_preference)) {
      post.gender_preference = gender_preference;
    }
    if (Array.isArray(lifestyle_tags)) post.lifestyle_tags = lifestyle_tags.map(String);
    if (move_in_date !== undefined) post.move_in_date = move_in_date || null;

    await post.save();

    return res.json({
      success: true,
      message: 'Cập nhật tin tìm bạn ở ghép thành công!',
      data: formatPost(post),
    });
  } catch (error) {
    console.error('❌ [updateRoommatePost Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/student/roommate-posts/:id/status
 * Đóng tin (CLOSED) hoặc mở lại (ACTIVE)
 */
const updateRoommatePostStatus = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const studentId = req.user.id;
    const postId = Number(req.params.id);
    const { status } = req.body || {};

    if (!['ACTIVE', 'CLOSED'].includes(status)) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'status phải là ACTIVE hoặc CLOSED' });
    }

    const post = await RoommatePost.findOne({
      where: { id: postId, author_id: studentId },
      transaction,
    });
    if (!post) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài đăng hoặc bạn không có quyền thay đổi',
      });
    }

    if (status === 'ACTIVE' && post.room_id) {
      const otherActive = await RoommatePost.findOne({
        where: { room_id: post.room_id, status: 'ACTIVE' },
        transaction,
      });
      if (otherActive && Number(otherActive.id) !== postId) {
        await transaction.rollback();
        return res.status(409).json({
          success: false,
          message: 'Phòng này đã có một tin khác đang hoạt động.',
        });
      }
    }

    post.status = status;
    await post.save({ transaction });

    const remainingActive = await RoommatePost.count({
      where: { author_id: studentId, status: 'ACTIVE' },
      transaction,
    });
    await StudentPreference.update(
      { need_roommate: remainingActive > 0 },
      { where: { user_id: studentId }, transaction }
    );

    await transaction.commit();

    return res.json({
      success: true,
      message: status === 'CLOSED' ? 'Đã đóng tin tìm bạn ở ghép!' : 'Đã mở lại tin tìm bạn ở ghép!',
      data: formatPost(post),
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error('❌ [updateRoommatePostStatus Error]:', error);
    next(error);
  }
};

module.exports = {
  listActiveRoommatePosts,
  getMyRoommatePostByRoom,
  createRoommatePost,
  updateRoommatePost,
  updateRoommatePostStatus,
};
