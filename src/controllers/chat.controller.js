const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const {
  Conversation,
  Message,
  Room,
  RoomImage,
  User,
} = require('../models');

/**
 * Lấy thông tin người đối diện + phòng (thumbnail) cho một conversation.
 */
const buildConversationPayload = (convPlain, currentUserId) => {
  const otherParty =
    String(convPlain.student_id) === String(currentUserId)
      ? convPlain.landlord
      : convPlain.student;

  const images = convPlain.room?.images || [];
  const coverImg = images.find((i) => i.is_cover) || images[0];

  return {
    id: convPlain.id,
    room_id: convPlain.room_id,
    last_message_at: convPlain.last_message_at,
    created_at: convPlain.created_at,
    other_party: otherParty
      ? {
          id: otherParty.id,
          full_name: otherParty.full_name,
          avatar_url: otherParty.avatar_url,
          phone_number: otherParty.phone_number,
          role: otherParty.role,
        }
      : null,
    room: convPlain.room
      ? {
          id: convPlain.room.id,
          title: convPlain.room.title,
          price: convPlain.room.price,
          address: `${convPlain.room.street_address}, ${convPlain.room.ward}, ${convPlain.room.district}, ${convPlain.room.province}`,
          thumbnail_url: coverImg ? coverImg.image_url : null,
        }
      : null,
    unread_count: convPlain.unread_count || 0,
    last_message: convPlain.last_message || null,
  };
};

/**
 * Kiểm tra user hiện tại có phải là thành viên của conversation không.
 * Trả về conversation nếu hợp lệ, ngược lại trả về null.
 */
const findConversationForUser = async (conversationId, userId) => {
  const conversation = await Conversation.findOne({
    where: {
      id: conversationId,
      [Op.or]: [{ student_id: userId }, { landlord_id: userId }],
    },
  });
  return conversation;
};

/**
 * POST /api/chat/conversations
 * Tạo (hoặc tái sử dụng) cuộc trò chuyện.
 * - STUDENT: body { room_id } -> chủ trọ được suy ra từ phòng.
 * - LANDLORD: body { student_id, room_id? } -> chủ động nhắn cho sinh viên.
 */
const createConversation = async (req, res, next) => {
  try {
    const currentUserId = req.user.id;
    const role = req.user.role;
    const { room_id, student_id } = req.body;

    let studentId;
    let landlordId;
    let resolvedRoomId = room_id ? Number(room_id) : null;

    if (role === 'STUDENT') {
      if (!room_id) {
        return res.status(400).json({
          success: false,
          message: 'Vui lòng cung cấp room_id để bắt đầu trò chuyện về phòng',
        });
      }

      const room = await Room.findByPk(room_id);
      if (!room) {
        return res.status(404).json({
          success: false,
          message: 'Phòng trọ không tồn tại',
        });
      }

      studentId = currentUserId;
      landlordId = room.landlord_id;
      resolvedRoomId = room.id;
    } else if (role === 'LANDLORD') {
      if (!student_id) {
        return res.status(400).json({
          success: false,
          message: 'Vui lòng cung cấp student_id của sinh viên cần nhắn',
        });
      }

      // Nếu có room_id, đảm bảo phòng thuộc về chủ trọ này
      if (resolvedRoomId) {
        const room = await Room.findOne({
          where: { id: resolvedRoomId, landlord_id: currentUserId },
        });
        if (!room) {
          return res.status(404).json({
            success: false,
            message: 'Phòng trọ không tồn tại hoặc không thuộc về bạn',
          });
        }
      }

      studentId = Number(student_id);
      landlordId = currentUserId;
    } else {
      return res.status(403).json({
        success: false,
        message: 'Chỉ sinh viên hoặc chủ trọ mới có thể bắt đầu trò chuyện',
      });
    }

    // Ràng buộc: không thể tự nhắn cho chính mình
    if (String(studentId) === String(landlordId)) {
      return res.status(400).json({
        success: false,
        message: 'Không thể tạo cuộc trò chuyện với chính mình',
      });
    }

    // Ràng buộc: cả hai tài khoản phải tồn tại và đang hoạt động
    const participants = await User.findAll({
      where: {
        id: { [Op.in]: [studentId, landlordId] },
        status: 'ACTIVE',
      },
      attributes: ['id', 'role'],
    });

    if (participants.length !== 2) {
      return res.status(400).json({
        success: false,
        message: 'Một trong hai tài khoản không tồn tại hoặc đã bị khóa',
      });
    }

    const studentAccount = participants.find((u) => String(u.id) === String(studentId));
    const landlordAccount = participants.find((u) => String(u.id) === String(landlordId));

    if (studentAccount.role !== 'STUDENT' || landlordAccount.role !== 'LANDLORD') {
      return res.status(400).json({
        success: false,
        message: 'Cuộc trò chuyện phải giữa một sinh viên và một chủ trọ hợp lệ',
      });
    }

    // Tái sử dụng conversation đã tồn tại (unique: student_id, landlord_id, room_id)
    let conversation = await Conversation.findOne({
      where: {
        student_id: studentId,
        landlord_id: landlordId,
        room_id: resolvedRoomId,
      },
      include: [
        { model: User, as: 'student', attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'] },
        { model: User, as: 'landlord', attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'] },
        {
          model: Room,
          as: 'room',
          attributes: ['id', 'title', 'price', 'street_address', 'ward', 'district', 'province'],
          include: [{ model: RoomImage, as: 'images', attributes: ['id', 'image_url', 'is_cover'] }],
        },
      ],
    });

    const isNew = !conversation;

    if (!conversation) {
      conversation = await Conversation.create({
        student_id: studentId,
        landlord_id: landlordId,
        room_id: resolvedRoomId,
      });

      // Nạp lại kèm associations để trả về payload đồng nhất
      conversation = await Conversation.findByPk(conversation.id, {
        include: [
          { model: User, as: 'student', attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'] },
          { model: User, as: 'landlord', attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'] },
          {
            model: Room,
            as: 'room',
            attributes: ['id', 'title', 'price', 'street_address', 'ward', 'district', 'province'],
            include: [{ model: RoomImage, as: 'images', attributes: ['id', 'image_url', 'is_cover'] }],
          },
        ],
      });
    }

    const plain = conversation.get({ plain: true });

    return res.status(isNew ? 201 : 200).json({
      success: true,
      message: isNew ? 'Tạo cuộc trò chuyện thành công' : 'Cuộc trò chuyện đã tồn tại',
      data: buildConversationPayload(plain, currentUserId),
    });
  } catch (error) {
    console.error('❌ [createConversation Error]:', error);
    next(error);
  }
};

/**
 * GET /api/chat/conversations
 * Danh sách cuộc trò chuyện của user hiện tại (có phân trang).
 * Query: page, limit
 */
const getMyConversations = async (req, res, next) => {
  try {
    const currentUserId = req.user.id;
    const { page = 1, limit = 20 } = req.query;

    const limitNum = Math.max(1, parseInt(limit) || 20);
    const pageNum = Math.max(1, parseInt(page) || 1);
    const offset = (pageNum - 1) * limitNum;

    const { count, rows: conversations } = await Conversation.findAndCountAll({
      where: {
        [Op.or]: [{ student_id: currentUserId }, { landlord_id: currentUserId }],
      },
      include: [
        { model: User, as: 'student', attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'] },
        { model: User, as: 'landlord', attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'] },
        {
          model: Room,
          as: 'room',
          attributes: ['id', 'title', 'price', 'street_address', 'ward', 'district', 'province'],
          include: [{ model: RoomImage, as: 'images', attributes: ['id', 'image_url', 'is_cover'] }],
        },
        {
          model: Message,
          as: 'messages',
          attributes: ['id', 'content', 'sender_id', 'is_read', 'created_at'],
          separate: true,
          limit: 1,
          order: [['created_at', 'DESC']],
        },
      ],
      order: [['last_message_at', 'DESC']],
      limit: limitNum,
      offset,
    });

    // Đếm tin nhắn chưa đọc (gửi tới user hiện tại) cho từng conversation
    const conversationIds = conversations.map((c) => c.id);
    const unreadRows = conversationIds.length
      ? await Message.findAll({
          where: {
            conversation_id: { [Op.in]: conversationIds },
            sender_id: { [Op.ne]: currentUserId },
            is_read: false,
          },
          group: ['conversation_id'],
          attributes: [
            'conversation_id',
            [sequelize.fn('COUNT', sequelize.col('id')), 'count'],
          ],
        })
      : [];

    const unreadMap = {};
    unreadRows.forEach((row) => {
      const cid = row.get('conversation_id');
      unreadMap[String(cid)] = parseInt(row.get('count'), 10) || 0;
    });

    const data = conversations.map((c) => {
      const plain = c.get({ plain: true });
      const lastMsg = plain.messages?.[0] || null;
      plain.unread_count = unreadMap[String(plain.id)] || 0;
      plain.last_message = lastMsg
        ? {
            id: lastMsg.id,
            content: lastMsg.content,
            sender_id: lastMsg.sender_id,
            is_read: lastMsg.is_read,
            created_at: lastMsg.created_at,
          }
        : null;
      return buildConversationPayload(plain, currentUserId);
    });

    return res.json({
      success: true,
      total: count,
      page: pageNum,
      totalPages: Math.ceil(count / limitNum),
      data,
    });
  } catch (error) {
    console.error('❌ [getMyConversations Error]:', error);
    next(error);
  }
};

/**
 * GET /api/chat/conversations/:id/messages
 * Lấy tin nhắn trong một cuộc trò chuyện (có phân trang, mới nhất trước).
 * Tự động đánh dấu tin nhắn của người kia là đã đọc.
 * Query: page, limit
 */
const getMessages = async (req, res, next) => {
  try {
    const currentUserId = req.user.id;
    const { id } = req.params;
    const { page = 1, limit = 30 } = req.query;

    const conversation = await findConversationForUser(id, currentUserId);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Cuộc trò chuyện không tồn tại hoặc bạn không có quyền truy cập',
      });
    }

    const limitNum = Math.max(1, parseInt(limit) || 30);
    const pageNum = Math.max(1, parseInt(page) || 1);
    const offset = (pageNum - 1) * limitNum;

    const { count, rows: messages } = await Message.findAndCountAll({
      where: { conversation_id: conversation.id },
      include: [
        { model: User, as: 'sender', attributes: ['id', 'full_name', 'avatar_url', 'role'] },
      ],
      order: [['created_at', 'DESC']],
      limit: limitNum,
      offset,
    });

    // Đánh dấu các tin nhắn của người đối diện là đã đọc
    await Message.update(
      { is_read: true },
      {
        where: {
          conversation_id: conversation.id,
          sender_id: { [Op.ne]: currentUserId },
          is_read: false,
        },
      }
    );

    // Trả về theo thứ tự thời gian tăng dần (cũ -> mới) cho dễ hiển thị
    const data = messages
      .map((m) => {
        const plain = m.get({ plain: true });
        return {
          id: plain.id,
          conversation_id: plain.conversation_id,
          sender_id: plain.sender_id,
          content: plain.content,
          is_read: plain.is_read,
          created_at: plain.created_at,
          sender: plain.sender,
        };
      })
      .reverse();

    return res.json({
      success: true,
      conversation_id: conversation.id,
      total: count,
      page: pageNum,
      totalPages: Math.ceil(count / limitNum),
      data,
    });
  } catch (error) {
    console.error('❌ [getMessages Error]:', error);
    next(error);
  }
};

/**
 * POST /api/chat/conversations/:id/messages
 * Gửi tin nhắn trong cuộc trò chuyện.
 * Body: { content }
 */
const sendMessage = async (req, res, next) => {
  try {
    const currentUserId = req.user.id;
    const { id } = req.params;
    const { content } = req.body;

    // Ràng buộc: nội dung không được để trống và <= 2000 ký tự
    if (!content || typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Nội dung tin nhắn không được để trống',
      });
    }

    const trimmed = content.trim();
    if (trimmed.length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'Nội dung tin nhắn không được vượt quá 2000 ký tự',
      });
    }

    const conversation = await findConversationForUser(id, currentUserId);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Cuộc trò chuyện không tồn tại hoặc bạn không có quyền truy cập',
      });
    }

    // Ràng buộc: không cho phép nhắn nếu tài khoản đối diện đã bị khóa
    const otherId =
      String(conversation.student_id) === String(currentUserId)
        ? conversation.landlord_id
        : conversation.student_id;

    const otherUser = await User.findByPk(otherId, { attributes: ['id', 'status'] });
    if (!otherUser || otherUser.status !== 'ACTIVE') {
      return res.status(400).json({
        success: false,
        message: 'Không thể gửi tin nhắn vì tài khoản đối diện đã bị khóa',
      });
    }

    const message = await Message.create({
      conversation_id: conversation.id,
      sender_id: currentUserId,
      content: trimmed,
      is_read: false,
    });

    // Cập nhật thời điểm hoạt động cuối của cuộc trò chuyện
    conversation.last_message_at = new Date();
    await conversation.save();

    const plain = message.get({ plain: true });

    return res.status(201).json({
      success: true,
      message: 'Gửi tin nhắn thành công',
      data: {
        id: plain.id,
        conversation_id: plain.conversation_id,
        sender_id: plain.sender_id,
        content: plain.content,
        is_read: plain.is_read,
        created_at: plain.created_at,
      },
    });
  } catch (error) {
    console.error('❌ [sendMessage Error]:', error);
    next(error);
  }
};

/**
 * PATCH /api/chat/conversations/:id/read
 * Đánh dấu toàn bộ tin nhắn của người đối diện trong cuộc trò chuyện là đã đọc.
 */
const markConversationRead = async (req, res, next) => {
  try {
    const currentUserId = req.user.id;
    const { id } = req.params;

    const conversation = await findConversationForUser(id, currentUserId);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Cuộc trò chuyện không tồn tại hoặc bạn không có quyền truy cập',
      });
    }

    const [updatedCount] = await Message.update(
      { is_read: true },
      {
        where: {
          conversation_id: conversation.id,
          sender_id: { [Op.ne]: currentUserId },
          is_read: false,
        },
      }
    );

    return res.json({
      success: true,
      message: 'Đã đánh dấu tất cả tin nhắn là đã đọc',
      data: {
        conversation_id: conversation.id,
        updated_count: updatedCount,
      },
    });
  } catch (error) {
    console.error('❌ [markConversationRead Error]:', error);
    next(error);
  }
};

module.exports = {
  createConversation,
  getMyConversations,
  getMessages,
  sendMessage,
  markConversationRead,
};