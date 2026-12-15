const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { Review, Room, User, Appointment, RoomTenant } = require('../models');
const { createNotification } = require('../services/notification.service');

const canStudentReviewRoom = async (studentId, roomId) => {
  if (!studentId || !roomId) return false;
  const tenant = await RoomTenant.findOne({
    where: {
      room_id: roomId,
      student_id: studentId,
      status: { [Op.in]: ['ACTIVE', 'ENDED'] },
    },
    attributes: ['id'],
  });
  if (tenant) return true;
  const completedAppointment = await Appointment.findOne({
    where: {
      room_id: roomId,
      student_id: studentId,
      status: 'COMPLETED',
    },
    attributes: ['id'],
  });
  return Boolean(completedAppointment);
};

const formatReview = (review) => {
  const plain = review.toJSON ? review.toJSON() : review;
  return {
    id: Number(plain.id),
    room_id: Number(plain.room_id),
    rating: Number(plain.rating),
    comment: plain.comment || '',
    landlord_reply: plain.landlord_reply || null,
    replied_at: plain.replied_at || null,
    created_at: plain.created_at,
    student: plain.student
      ? {
          id: Number(plain.student.id),
          full_name: plain.student.full_name,
          avatar_url: plain.student.avatar_url || null,
        }
      : null,
    room: plain.room
      ? {
          id: Number(plain.room.id),
          title: plain.room.title,
        }
      : null,
  };
};

const computeSummary = (reviews) => {
  const count = reviews.length;
  if (count === 0) return { average_rating: 0, review_count: 0 };
  const sum = reviews.reduce((acc, r) => acc + Number(r.rating || 0), 0);
  return {
    average_rating: Math.round((sum / count) * 10) / 10,
    review_count: count,
  };
};

/**
 * GET /api/rooms/:id/reviews
 */
const getRoomReviews = async (req, res, next) => {
  try {
    const roomId = Number(req.params.id);
    const limitNum = Math.min(100, Math.max(1, parseInt(req.query && req.query.limit, 10) || 50));
    const pageNum = Math.max(1, parseInt(req.query && req.query.page, 10) || 1);
    const offset = (pageNum - 1) * limitNum;

    const reviews = await Review.findAll({
      where: { room_id: roomId },
      include: [
        { model: User, as: 'student', attributes: ['id', 'full_name', 'avatar_url'] },
        { model: Room, as: 'room', attributes: ['id', 'title'] },
      ],
      order: [['created_at', 'DESC']],
      limit: limitNum,
      offset,
    });
    const formatted = reviews.map(formatReview);
    const canReview = req.user && req.user.id
      ? await canStudentReviewRoom(req.user.id, roomId)
      : false;
    return res.json({
      success: true,
      data: {
        reviews: formatted,
        summary: computeSummary(formatted),
        can_review: canReview,
      },
    });
  } catch (error) {
    console.error('❌ [getRoomReviews Error]:', error);
    next(error);
  }
};

/**
 * POST /api/student/reviews
 */
const createStudentReview = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { room_id, rating, comment } = req.body || {};
    const roomId = Number(room_id);
    const ratingNum = Number(rating);

    const room = await Room.findByPk(roomId);
    if (!room) {
      return res.status(404).json({ success: false, message: 'Phòng trọ không tồn tại' });
    }

    const eligible = await canStudentReviewRoom(studentId, roomId);
    if (!eligible) {
      return res.status(403).json({
        success: false,
        message: 'Bạn chỉ có thể đánh giá phòng sau khi đã thuê hoặc hoàn thành xem phòng',
      });
    }

    let review = await Review.findOne({ where: { room_id: roomId, student_id: studentId } });
    if (review) {
      review.rating = ratingNum;
      review.comment = comment ? String(comment).trim() : '';
      await review.save();
    } else {
      review = await Review.create({
        room_id: roomId,
        student_id: studentId,
        rating: ratingNum,
        comment: comment ? String(comment).trim() : '',
      });
    }

    const full = await Review.findByPk(review.id, {
      include: [
        { model: User, as: 'student', attributes: ['id', 'full_name', 'avatar_url'] },
        { model: Room, as: 'room', attributes: ['id', 'title'] },
      ],
    });

    createNotification({
      userId: room.landlord_id,
      title: 'Đánh giá mới về phòng trọ',
      body: `Phòng "${room.title}" vừa nhận được đánh giá ${ratingNum}★.`,
      type: 'REVIEW',
      referenceId: roomId,
    });

    return res.status(201).json({
      success: true,
      message: 'Gửi đánh giá thành công',
      data: formatReview(full),
    });
  } catch (error) {
    console.error('❌ [createStudentReview Error]:', error);
    next(error);
  }
};

/**
 * GET /api/landlord/reviews
 */
const getLandlordReviews = async (req, res, next) => {
  try {
    const landlordId = req.user.id;
    const limitNum = Math.min(100, Math.max(1, parseInt(req.query && req.query.limit, 10) || 50));
    const pageNum = Math.max(1, parseInt(req.query && req.query.page, 10) || 1);
    const offset = (pageNum - 1) * limitNum;

    const [aggRow] = await Review.findAll({
      include: [
        {
          model: Room,
          as: 'room',
          where: { landlord_id: landlordId },
          attributes: [],
          required: true,
        },
      ],
      attributes: [
        [sequelize.fn('COUNT', sequelize.col('Review.id')), 'review_count'],
        [sequelize.fn('AVG', sequelize.col('Review.rating')), 'average_rating'],
      ],
      raw: true,
    });

    const reviews = await Review.findAll({
      include: [
        {
          model: Room,
          as: 'room',
          where: { landlord_id: landlordId },
          attributes: ['id', 'title'],
          required: true,
        },
        { model: User, as: 'student', attributes: ['id', 'full_name', 'avatar_url'] },
      ],
      order: [['created_at', 'DESC']],
      limit: limitNum,
      offset,
    });
    const formatted = reviews.map(formatReview);
    const summary = aggRow && aggRow.review_count !== undefined
      ? {
          average_rating: Math.round(Number(aggRow.average_rating || 0) * 10) / 10,
          review_count: Number(aggRow.review_count || 0),
        }
      : computeSummary(formatted);
    return res.json({
      success: true,
      data: {
        reviews: formatted,
        summary,
        can_review: false,
      },
    });
  } catch (error) {
    console.error('❌ [getLandlordReviews Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/landlord/reviews/:id/reply
 */
const replyToReview = async (req, res, next) => {
  try {
    const landlordId = req.user.id;
    const reviewId = Number(req.params.id);
    if (!Number.isInteger(reviewId) || reviewId <= 0) {
      return res.status(400).json({ success: false, message: 'ID đánh giá không hợp lệ' });
    }
    const rawReply = (req.body && (req.body.reply ?? req.body.landlord_reply)) || '';
    const reply = String(rawReply).trim();

    if (!reply) {
      return res.status(400).json({ success: false, message: 'Nội dung phản hồi không được để trống' });
    }

    const review = await Review.findByPk(reviewId, {
      include: [
        { model: Room, as: 'room', attributes: ['id', 'title', 'landlord_id'] },
        { model: User, as: 'student', attributes: ['id', 'full_name', 'avatar_url'] },
      ],
    });

    if (!review || !review.room || Number(review.room.landlord_id) !== Number(landlordId)) {
      return res.status(404).json({
        success: false,
        message: 'Đánh giá không tồn tại hoặc bạn không có quyền phản hồi',
      });
    }

    review.landlord_reply = reply;
    review.replied_at = new Date();
    await review.save();

    return res.json({
      success: true,
      message: 'Phản hồi đánh giá thành công',
      data: formatReview(review),
    });
  } catch (error) {
    console.error('❌ [replyToReview Error]:', error);
    next(error);
  }
};

module.exports = {
  getRoomReviews,
  createStudentReview,
  getLandlordReviews,
  replyToReview,
};
