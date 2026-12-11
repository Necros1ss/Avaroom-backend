const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const {
  Conversation,
  Message,
  User,
  Room,
  RoomImage
} = require('../models');
const { markUserPendingDelivered } = require('../socket/deliveryHelper');
const {
  isPositiveInt,
  isParticipant,
  sendChatMessage,
  markConversationRead,
} = require('../services/chat.service');
const { resolveImageUrl } = require('./room.controller');

const getConversationMeta = async (conversationId, currentUserId) => {
  const [unreadCount, latestMessage] = await Promise.all([
    Message.count({
      where: {
        conversation_id: conversationId,
        sender_id: { [Op.ne]: currentUserId },
        is_read: false,
      },
    }),
    Message.findOne({
      where: { conversation_id: conversationId },
      order: [['created_at', 'DESC'], ['id', 'DESC']],
      attributes: ['id', 'conversation_id', 'sender_id', 'content', 'is_delivered', 'is_read', 'created_at'],
    }),
  ]);
  return { unreadCount, latestMessage };
};

/**
 * Helper: Format thông tin phòng trọ cho cuộc trò chuyện
 */
const formatRoomInfo = (room) => {
  if (!room) return null;
  const plain = room.get ? room.get({ plain: true }) : room;
  const images = Array.isArray(plain.images) ? plain.images : [];
  const coverImg = images.find(img => img.is_cover) || images[0];
  const addressParts = [plain.street_address, plain.ward, plain.district, plain.province].filter(Boolean);

  return {
    id: plain.id,
    title: plain.title,
    price: Math.round(Number(plain.price) || 0),
    area: plain.area_sqm != null ? Number(plain.area_sqm) : (plain.area != null ? Number(plain.area) : null),
    district: plain.district,
    city: plain.province,
    address: addressParts.join(', '),
    thumbnail_url: coverImg ? resolveImageUrl(coverImg.image_url) : null,
  };
};

/**
 * Helper: Format một conversation object kèm thông tin đối phương (partner)
 */
const formatConversationForUser = (conversation, currentUserId, unreadCount = 0, latestMessage = null) => {
  const plain = conversation.get ? conversation.get({ plain: true }) : conversation;
  const isStudent = Number(plain.student_id) === Number(currentUserId);
  const partnerUser = isStudent ? plain.landlord : plain.student;

  return {
    id: plain.id,
    student_id: plain.student_id,
    landlord_id: plain.landlord_id,
    room_id: plain.room_id,
    partner: partnerUser ? {
      id: partnerUser.id,
      full_name: partnerUser.full_name,
      avatar_url: partnerUser.avatar_url,
      phone_number: partnerUser.phone_number,
      role: partnerUser.role,
    } : null,
    room: formatRoomInfo(plain.room),
    last_message: latestMessage ? {
      id: latestMessage.id,
      conversation_id: latestMessage.conversation_id,
      sender_id: latestMessage.sender_id,
      content: latestMessage.content,
      is_delivered: Boolean(latestMessage.is_delivered || latestMessage.is_read),
      is_read: Boolean(latestMessage.is_read),
      created_at: latestMessage.created_at,
    } : null,
    unread_count: unreadCount,
    last_message_at: plain.last_message_at,
    created_at: plain.created_at,
    updated_at: plain.updated_at,
  };
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * API 1: POST /api/chat/conversations
 * Khởi tạo hoặc lấy cuộc trò chuyện giữa Sinh viên và Chủ trọ
 * Phân quyền: Chỉ STUDENT mới có quyền khởi tạo
 * ─────────────────────────────────────────────────────────────────────────────
 */
const createOrGetConversation = async (req, res, next) => {
  try {
    const currentUserId = req.userId;
    const isLandlordCaller = req.user.role === 'LANDLORD';

    // 1. Cho phép STUDENT và LANDLORD khởi tạo cuộc trò chuyện
    if (req.user.role !== 'STUDENT' && !isLandlordCaller) {
      return res.status(403).json({
        success: false,
        message: 'Chỉ tài khoản sinh viên hoặc chủ trọ mới có quyền khởi tạo cuộc trò chuyện',
      });
    }

    const { recipient_id, landlord_id, student_id, room_id } = req.body;
    const rawTargetId = recipient_id !== undefined && recipient_id !== null
      ? recipient_id
      : (isLandlordCaller ? student_id : landlord_id);

    // 2. Kiểm tra ID người nhận
    if (!isPositiveInt(rawTargetId)) {
      return res.status(400).json({
        success: false,
        message: isLandlordCaller
          ? 'Vui lòng cung cấp recipient_id hoặc student_id hợp lệ (số nguyên dương)'
          : 'Vui lòng cung cấp recipient_id hoặc landlord_id hợp lệ (số nguyên dương)',
      });
    }

    const targetUserId = Number(rawTargetId);

    // Không được tự chat với chính mình
    if (Number(targetUserId) === Number(currentUserId)) {
      return res.status(400).json({
        success: false,
        message: 'Không thể khởi tạo cuộc trò chuyện với chính tài khoản của bạn',
      });
    }

    // 3. Xác minh người nhận có tồn tại và có role phù hợp
    const recipient = await User.findByPk(targetUserId, {
      attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role', 'status'],
    });

    if (!recipient) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy tài khoản người nhận được chỉ định',
      });
    }

    if (isLandlordCaller && recipient.role !== 'STUDENT') {
      return res.status(400).json({
        success: false,
        message: 'Chủ trọ chỉ có thể khởi tạo cuộc trò chuyện với sinh viên',
      });
    }

    if (recipient.role !== 'LANDLORD' && recipient.role !== 'STUDENT') {
      return res.status(400).json({
        success: false,
        message: 'Chỉ hỗ trợ nhắn tin với chủ trọ hoặc sinh viên',
      });
    }

    if (recipient.status !== 'ACTIVE') {
      return res.status(400).json({
        success: false,
        message: 'Tài khoản người nhận hiện đang bị khóa hoặc ngưng hoạt động',
      });
    }

    // 4. Nếu có room_id: kiểm tra phòng trọ tồn tại và thuộc chủ trọ tương ứng
    let targetRoomId = null;
    let roomInstance = null;

    if (room_id !== undefined && room_id !== null && room_id !== '') {
      const parsedRoomId = parseInt(room_id, 10);
      if (isNaN(parsedRoomId) || parsedRoomId <= 0) {
        return res.status(400).json({
          success: false,
          message: 'room_id không hợp lệ',
        });
      }

      roomInstance = await Room.findByPk(parsedRoomId, {
        include: [{
          model: RoomImage,
          as: 'images',
          attributes: ['image_url', 'is_cover'],
        }],
      });

      if (!roomInstance) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy phòng trọ được chỉ định',
        });
      }

      const expectedLandlordId = isLandlordCaller
        ? Number(currentUserId)
        : (recipient.role === 'LANDLORD' ? targetUserId : null);
      if (expectedLandlordId !== null && parseInt(roomInstance.landlord_id, 10) !== expectedLandlordId) {
        return res.status(400).json({
          success: false,
          message: 'Phòng trọ này không thuộc về chủ trọ được chỉ định',
        });
      }

      targetRoomId = parsedRoomId;
    }

    // 5. Tìm kiếm cuộc trò chuyện đã tồn tại (kiểm tra 2 chiều qua Op.or)
    const whereCondition = isLandlordCaller
      ? {
          student_id: targetUserId,
          landlord_id: currentUserId,
          room_id: targetRoomId,
        }
      : {
          student_id: currentUserId,
          landlord_id: targetUserId,
          room_id: targetRoomId,
        };
    const findExistingCondition = {
      room_id: targetRoomId,
      [Op.or]: [
        { student_id: currentUserId, landlord_id: targetUserId },
        { student_id: targetUserId, landlord_id: currentUserId },
      ],
    };

    const includeOptions = [
      {
        model: User,
        as: 'student',
        attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'],
      },
      {
        model: User,
        as: 'landlord',
        attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'],
      },
      {
        model: Room,
        as: 'room',
        include: [{
          model: RoomImage,
          as: 'images',
          attributes: ['image_url', 'is_cover'],
        }],
      },
    ];

    let conversation = await Conversation.findOne({
      where: findExistingCondition,
      include: includeOptions,
    });

    if (conversation) {
      const { unreadCount, latestMessage } = await getConversationMeta(conversation.id, currentUserId);
      return res.status(200).json({
        success: true,
        message: 'Lấy cuộc trò chuyện thành công',
        data: formatConversationForUser(conversation, currentUserId, unreadCount, latestMessage),
      });
    }

    // 6. Nếu chưa có, tạo mới trong Transaction (Xử lý an toàn Race Condition)
    const transaction = await sequelize.transaction();
    try {
      const newConv = await Conversation.create(whereCondition, { transaction });
      await transaction.commit();

      // Nạp lại đầy đủ quan hệ để format
      conversation = await Conversation.findByPk(newConv.id, {
        include: includeOptions,
      });

      return res.status(201).json({
        success: true,
        message: 'Khởi tạo cuộc trò chuyện thành công',
        data: formatConversationForUser(conversation, currentUserId),
      });
    } catch (createError) {
      await transaction.rollback();

      // Nếu gặp xung đột Unique Constraint do gửi đồng thời (Race Condition)
      if (createError.name === 'SequelizeUniqueConstraintError') {
        conversation = await Conversation.findOne({
          where: findExistingCondition,
          include: includeOptions,
        });

        if (conversation) {
          const { unreadCount, latestMessage } = await getConversationMeta(conversation.id, currentUserId);
          return res.status(200).json({
            success: true,
            message: 'Lấy cuộc trò chuyện thành công',
            data: formatConversationForUser(conversation, currentUserId, unreadCount, latestMessage),
          });
        }
      }
      throw createError;
    }
  } catch (error) {
    console.error('❌ [createOrGetConversation Error]:', error);
    next(error);
  }
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * API 2: GET /api/chat/conversations
 * Lấy danh sách cuộc trò chuyện của người dùng hiện tại (Hỗ trợ cả STUDENT & LANDLORD)
 * ─────────────────────────────────────────────────────────────────────────────
 */
const getConversations = async (req, res, next) => {
  try {
    const currentUserId = req.userId;

    const { page = 1, limit = 20 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    // Hỗ trợ cả cuộc trò chuyện STUDENT-LANDLORD và STUDENT-STUDENT
    const whereCondition = {
      [Op.or]: [
        { student_id: currentUserId },
        { landlord_id: currentUserId },
      ],
      last_message_at: { [Op.ne]: null },
    };

    const { count, rows: conversations } = await Conversation.findAndCountAll({
      where: whereCondition,
      include: [
        {
          model: User,
          as: 'student',
          attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'],
        },
        {
          model: User,
          as: 'landlord',
          attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'],
        },
        {
          model: Room,
          as: 'room',
          include: [{
            model: RoomImage,
            as: 'images',
            attributes: ['image_url', 'is_cover'],
          }],
        },
      ],
      order: [
        ['last_message_at', 'DESC'],
        ['id', 'DESC'],
      ],
      limit: limitNum,
      offset,
      distinct: true,
    });

    if (conversations.length === 0) {
      return res.json({
        success: true,
        data: {
          conversations: [],
          pagination: {
            page: pageNum,
            limit: limitNum,
            total: count,
            total_pages: Math.ceil(count / limitNum) || 1,
          },
        },
      });
    }

    const conversationIds = conversations.map(c => c.id);

    // Truy vấn batch đếm số tin nhắn chưa đọc cho từng cuộc trò chuyện
    const unreadCounts = await Message.findAll({
      attributes: [
        'conversation_id',
        [sequelize.fn('COUNT', sequelize.col('id')), 'count'],
      ],
      where: {
        conversation_id: { [Op.in]: conversationIds },
        sender_id: { [Op.ne]: currentUserId },
        is_read: false,
      },
      group: ['conversation_id'],
      raw: true,
    });

    const unreadMap = new Map();
    unreadCounts.forEach(u => {
      unreadMap.set(String(u.conversation_id), parseInt(u.count, 10) || 0);
    });

    // Đánh dấu đã nhận trước khi đọc tin mới nhất để response phản ánh đúng trạng thái is_delivered
    await markUserPendingDelivered(req.app.get('io'), currentUserId);

    // Lấy tin nhắn mới nhất cho từng cuộc hội thoại (1 query duy nhất, tránh N+1)
    const latestMessageRows = await sequelize.query(
      `SELECT DISTINCT ON (conversation_id)
         id, conversation_id, sender_id, content, is_delivered, is_read, created_at
       FROM messages
       WHERE conversation_id IN (:conversationIds)
       ORDER BY conversation_id, created_at DESC, id DESC`,
      {
        replacements: { conversationIds },
        type: sequelize.QueryTypes.SELECT,
      }
    );

    const latestMessageMap = new Map();
    latestMessageRows.forEach(msg => {
      latestMessageMap.set(String(msg.conversation_id), msg);
    });

    const formattedConversations = conversations.map((conv) => {
      const unreadCount = unreadMap.get(String(conv.id)) || 0;
      const latestMessage = latestMessageMap.get(String(conv.id)) || null;
      return formatConversationForUser(conv, currentUserId, unreadCount, latestMessage);
    });

    return res.json({
      success: true,
      data: {
        conversations: formattedConversations,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: count,
          total_pages: Math.ceil(count / limitNum) || 1,
        },
      },
    });
  } catch (error) {
    console.error('❌ [getConversations Error]:', error);
    next(error);
  }
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * API 3: GET /api/chat/conversations/:conversationId
 * Chi tiết một cuộc trò chuyện
 * Bảo mật: Chống IDOR, chỉ người tham gia (Student hoặc Landlord) mới được xem
 * ─────────────────────────────────────────────────────────────────────────────
 */
const getConversationDetail = async (req, res, next) => {
  try {
    const currentUserId = req.userId;
    const { conversationId } = req.params;

    if (!isPositiveInt(conversationId)) {
      return res.status(400).json({
        success: false,
        message: 'conversationId không hợp lệ',
      });
    }

    const conversation = await Conversation.findByPk(conversationId, {
      include: [
        {
          model: User,
          as: 'student',
          attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'],
        },
        {
          model: User,
          as: 'landlord',
          attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role'],
        },
        {
          model: Room,
          as: 'room',
          include: [{
            model: RoomImage,
            as: 'images',
            attributes: ['image_url', 'is_cover'],
          }],
        },
      ],
    });

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện này',
      });
    }

    // Kiểm tra quyền sở hữu cuộc trò chuyện (Anti-IDOR)
    if (!isParticipant(conversation, currentUserId)) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền truy cập cuộc trò chuyện này',
      });
    }

    // Đếm tin chưa đọc của cuộc trò chuyện này
    const unreadCount = await Message.count({
      where: {
        conversation_id: conversation.id,
        sender_id: { [Op.ne]: currentUserId },
        is_read: false,
      },
    });

    // Lấy tin nhắn mới nhất
    const latestMessage = await Message.findOne({
      where: { conversation_id: conversation.id },
      order: [['created_at', 'DESC'], ['id', 'DESC']],
      attributes: ['id', 'conversation_id', 'sender_id', 'content', 'is_delivered', 'is_read', 'created_at'],
    });

    return res.json({
      success: true,
      data: formatConversationForUser(conversation, currentUserId, unreadCount, latestMessage),
    });
  } catch (error) {
    console.error('❌ [getConversationDetail Error]:', error);
    next(error);
  }
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * API 4: POST /api/chat/conversations/:conversationId/messages
 * Gửi tin nhắn mới (Authoritative Write Path)
 * Hỗ trợ cả STUDENT và LANDLORD
 * ─────────────────────────────────────────────────────────────────────────────
 */
const sendMessage = async (req, res, next) => {
  try {
    const result = await sendChatMessage({
      io: req.app.get('io'),
      conversationId: req.params.conversationId,
      senderId: req.userId,
      content: req.body?.content,
      messageType: req.body?.message_type,
      mediaUrl: req.body?.media_url,
    });

    if (!result.ok) {
      return res.status(result.status).json({
        success: false,
        message: result.message,
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Gửi tin nhắn thành công',
      data: {
        ...result.data,
        is_mine: true,
      },
    });
  } catch (error) {
    console.error('❌ [sendMessage Error]:', error);
    next(error);
  }
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * API 5: GET /api/chat/conversations/:conversationId/messages
 * Tải lịch sử tin nhắn của cuộc trò chuyện (Hỗ trợ phân trang)
 * Hỗ trợ cả STUDENT và LANDLORD
 * ─────────────────────────────────────────────────────────────────────────────
 */
const getMessages = async (req, res, next) => {
  try {
    const currentUserId = req.userId;
    const { conversationId } = req.params;
    const { page = 1, limit = 20 } = req.query;

    if (!isPositiveInt(conversationId)) {
      return res.status(400).json({
        success: false,
        message: 'conversationId không hợp lệ',
      });
    }

    // 1. Xác minh cuộc trò chuyện và quyền truy cập
    const conversation = await Conversation.findByPk(conversationId);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện',
      });
    }

    if (!isParticipant(conversation, currentUserId)) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền xem tin nhắn của cuộc trò chuyện này',
      });
    }

    // 2. Phân trang
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    // Sắp xếp theo thứ tự mới nhất trước để tiện phân trang
    const { count, rows: messages } = await Message.findAndCountAll({
      where: { conversation_id: conversation.id },
      order: [
        ['created_at', 'DESC'],
        ['id', 'DESC'],
      ],
      limit: limitNum,
      offset,
    });

    const formattedMessages = messages.map(msg => ({
      id: msg.id,
      conversation_id: msg.conversation_id,
      sender_id: msg.sender_id,
      content: msg.content,
      message_type: msg.message_type || 'TEXT',
      media_url: msg.media_url ? resolveImageUrl(msg.media_url) : null,
      is_delivered: Boolean(msg.is_delivered || msg.is_read),
      is_read: Boolean(msg.is_read),
      created_at: msg.created_at,
      is_mine: (Number(msg.sender_id) === Number(currentUserId)),
    }));

    return res.json({
      success: true,
      data: {
        messages: formattedMessages,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: count,
          total_pages: Math.ceil(count / limitNum) || 1,
          has_more: (offset + limitNum) < count,
        },
      },
    });
  } catch (error) {
    console.error('❌ [getMessages Error]:', error);
    next(error);
  }
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * API 6: PATCH /api/chat/conversations/:conversationId/read
 * Đánh dấu tin nhắn trong cuộc trò chuyện là đã đọc
 * Chỉ cập nhật tin do ĐỐI PHƯƠNG gửi, không đánh dấu tin của chính mình
 * ─────────────────────────────────────────────────────────────────────────────
 */
const markMessagesAsRead = async (req, res, next) => {
  try {
    const result = await markConversationRead({
      io: req.app.get('io'),
      conversationId: req.params.conversationId,
      userId: req.userId,
    });

    if (!result.ok) {
      return res.status(result.status).json({
        success: false,
        message: result.message,
      });
    }

    return res.json({
      success: true,
      message: 'Đã cập nhật trạng thái đã đọc thành công',
      data: result.data,
    });
  } catch (error) {
    console.error('❌ [markMessagesAsRead Error]:', error);
    next(error);
  }
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * API 7: GET /api/chat/unread-count
 * Lấy tổng số lượng tin nhắn chưa đọc của người dùng trên toàn hệ thống
 * Phục vụ hiển thị Badge thông báo tin nhắn mới
 * ─────────────────────────────────────────────────────────────────────────────
 */
const getTotalUnreadCount = async (req, res, next) => {
  try {
    const currentUserId = req.userId;

    // 1. Tìm tất cả ID cuộc trò chuyện mà người dùng tham gia (STUDENT-LANDLORD hoặc STUDENT-STUDENT)
    const conversationCondition = {
      [Op.or]: [
        { student_id: currentUserId },
        { landlord_id: currentUserId },
      ],
    };

    const conversations = await Conversation.findAll({
      where: conversationCondition,
      attributes: ['id'],
      raw: true,
    });

    if (conversations.length === 0) {
      return res.json({
        success: true,
        data: {
          unread_count: 0,
        },
      });
    }

    const conversationIds = conversations.map(c => c.id);

    // 2. Đếm các tin nhắn thuộc các cuộc hội thoại này do ĐỐI PHƯƠNG gửi mà chưa đọc
    const totalUnread = await Message.count({
      where: {
        conversation_id: { [Op.in]: conversationIds },
        sender_id: { [Op.ne]: currentUserId },
        is_read: false,
      },
    });

    return res.json({
      success: true,
      data: {
        unread_count: totalUnread,
      },
    });
  } catch (error) {
    console.error('❌ [getTotalUnreadCount Error]:', error);
    next(error);
  }
};

const uploadChatMedia = (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'Vui lòng chọn ảnh hoặc video để gửi' });
  }
  const isVideo = req.file.mimetype && req.file.mimetype.startsWith('video/');
  const relativeUrl = `/uploads/chat/${req.file.filename}`;
  return res.status(201).json({
    success: true,
    message: 'Tải tệp lên thành công',
    data: {
      url: relativeUrl,
      full_url: resolveImageUrl(relativeUrl),
      media_type: isVideo ? 'VIDEO' : 'IMAGE',
    },
  });
};

module.exports = {
  createOrGetConversation,
  getConversations,
  getConversationDetail,
  sendMessage,
  uploadChatMedia,
  getMessages,
  markMessagesAsRead,
  getTotalUnreadCount,
};
