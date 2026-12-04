const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const {
  Conversation,
  Message,
  User,
  Room,
  RoomImage
} = require('../models');
const {
  isUserOnline,
  emitDeliveredReceipt,
  markUserPendingDelivered,
} = require('../socket/deliveryHelper');

const isPositiveInt = (val) => /^\d+$/.test(String(val)) && Number(val) > 0;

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
    district: plain.district,
    city: plain.province,
    address: addressParts.join(', '),
    thumbnail_url: coverImg ? coverImg.image_url : null,
  };
};

/**
 * Helper: Format một conversation object kèm thông tin đối phương (partner)
 */
const formatConversationForUser = (conversation, currentUserId, unreadCount = 0, latestMessage = null) => {
  const plain = conversation.get ? conversation.get({ plain: true }) : conversation;
  const isStudent = (plain.student_id === currentUserId);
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
    const studentId = req.userId;

    // 1. Chỉ STUDENT mới có quyền khởi tạo cuộc trò chuyện mới
    if (req.user.role !== 'STUDENT') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ tài khoản sinh viên (STUDENT) mới có quyền khởi tạo cuộc trò chuyện với chủ trọ',
      });
    }

    const { landlord_id, room_id } = req.body;

    // 2. Kiểm tra landlord_id
    if (!landlord_id || isNaN(parseInt(landlord_id, 10))) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp landlord_id hợp lệ (số nguyên dương)',
      });
    }

    const targetLandlordId = parseInt(landlord_id, 10);

    // Không được tự chat với chính mình
    if (targetLandlordId === studentId) {
      return res.status(400).json({
        success: false,
        message: 'Không thể khởi tạo cuộc trò chuyện với chính tài khoản của bạn',
      });
    }

    // 3. Xác minh chủ trọ có tồn tại và đúng role LANDLORD
    const landlord = await User.findByPk(targetLandlordId, {
      attributes: ['id', 'full_name', 'avatar_url', 'phone_number', 'role', 'status'],
    });

    if (!landlord) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy tài khoản chủ trọ được chỉ định',
      });
    }

    if (landlord.role !== 'LANDLORD') {
      return res.status(400).json({
        success: false,
        message: 'Tài khoản người nhận không phải là chủ trọ (LANDLORD)',
      });
    }

    if (landlord.status !== 'ACTIVE') {
      return res.status(400).json({
        success: false,
        message: 'Tài khoản chủ trọ hiện đang bị khóa hoặc ngưng hoạt động',
      });
    }

    // 4. Nếu có room_id: kiểm tra phòng trọ tồn tại và thuộc quyền sở hữu của chủ trọ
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

      // Xác minh phòng thuộc về chính landlord này
      if (parseInt(roomInstance.landlord_id, 10) !== targetLandlordId) {
        return res.status(400).json({
          success: false,
          message: 'Phòng trọ này không thuộc về chủ trọ được chỉ định',
        });
      }

      targetRoomId = parsedRoomId;
    }

    // 5. Tìm kiếm cuộc trò chuyện đã tồn tại (đối chiếu điều kiện room_id hoặc room_id IS NULL)
    const whereCondition = {
      student_id: studentId,
      landlord_id: targetLandlordId,
      room_id: targetRoomId,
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
      where: whereCondition,
      include: includeOptions,
    });

    if (conversation) {
      const { unreadCount, latestMessage } = await getConversationMeta(conversation.id, studentId);
      return res.status(200).json({
        success: true,
        message: 'Lấy cuộc trò chuyện thành công',
        data: formatConversationForUser(conversation, studentId, unreadCount, latestMessage),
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
        data: formatConversationForUser(conversation, studentId),
      });
    } catch (createError) {
      await transaction.rollback();

      // Nếu gặp xung đột Unique Constraint do gửi đồng thời (Race Condition)
      if (createError.name === 'SequelizeUniqueConstraintError') {
        conversation = await Conversation.findOne({
          where: whereCondition,
          include: includeOptions,
        });

        if (conversation) {
          const { unreadCount, latestMessage } = await getConversationMeta(conversation.id, studentId);
          return res.status(200).json({
            success: true,
            message: 'Lấy cuộc trò chuyện thành công',
            data: formatConversationForUser(conversation, studentId, unreadCount, latestMessage),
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
    const isLandlord = (req.user.role === 'LANDLORD');

    const { page = 1, limit = 20 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    // Lọc theo vai trò: Sinh viên lấy student_id, Chủ trọ lấy landlord_id
    const whereCondition = isLandlord
      ? { landlord_id: currentUserId }
      : { student_id: currentUserId };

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

    // Đánh dấu đã nhận cho các tin nhắn đối phương gửi khi người dùng tải danh sách hội thoại
    await markUserPendingDelivered(req.app.get('io'), currentUserId);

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
    if (conversation.student_id !== currentUserId && conversation.landlord_id !== currentUserId) {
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
    const currentUserId = req.userId;
    const { conversationId } = req.params;
    const { content } = req.body;

    if (!isPositiveInt(conversationId)) {
      return res.status(400).json({
        success: false,
        message: 'conversationId không hợp lệ',
      });
    }

    // 1. Kiểm duyệt nội dung tin nhắn
    if (!content || typeof content !== 'string' || content.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Nội dung tin nhắn không được để trống',
      });
    }

    const trimmedContent = content.trim();

    if (trimmedContent.length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'Nội dung tin nhắn tối đa 2000 ký tự',
      });
    }

    // 2. Xác minh cuộc trò chuyện tồn tại
    const conversation = await Conversation.findByPk(conversationId);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện để gửi tin nhắn',
      });
    }

    // 3. Xác minh quyền gửi tin nhắn (Chỉ người tham gia mới được gửi)
    if (conversation.student_id !== currentUserId && conversation.landlord_id !== currentUserId) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền gửi tin nhắn trong cuộc trò chuyện này',
      });
    }

    // 4. Kiểm tra người nhận online hay không để set trạng thái Đã nhận, rồi lưu DB
    const io = req.app.get('io');
    const recipientId = (Number(conversation.student_id) === Number(currentUserId))
      ? Number(conversation.landlord_id)
      : Number(conversation.student_id);
    const delivered = await isUserOnline(io, recipientId);

    const transaction = await sequelize.transaction();
    try {
      const message = await Message.create(
        {
          conversation_id: conversation.id,
          sender_id: currentUserId, // TUYỆT ĐỐI lấy từ JWT
          content: trimmedContent,
          is_delivered: delivered,
          is_read: false,
        },
        { transaction }
      );

      // Cập nhật mốc thời gian hoạt động gần nhất của cuộc hội thoại
      await conversation.update(
        { last_message_at: message.created_at },
        { transaction }
      );

      await transaction.commit();

      const responseMessage = {
        id: message.id,
        conversation_id: message.conversation_id,
        sender_id: message.sender_id,
        content: message.content,
        is_delivered: Boolean(message.is_delivered),
        is_read: Boolean(message.is_read),
        created_at: message.created_at,
        is_mine: true,
      };

      // Realtime Synchronization với Socket.IO (Chỉ phát tán sau khi transaction commit thành công)
      if (io) {
        const realtimePayload = {
          id: message.id,
          conversation_id: message.conversation_id,
          sender_id: message.sender_id,
          content: message.content,
          is_delivered: Boolean(message.is_delivered),
          is_read: Boolean(message.is_read),
          created_at: message.created_at,
        };

        io.to(`conversation_${conversation.id}`).emit('new_message', realtimePayload);

        io.to(`user_${recipientId}`).emit('conversation_updated', {
          conversation_id: Number(conversation.id),
          last_message: {
            id: message.id,
            content: message.content,
            sender_id: message.sender_id,
            is_delivered: Boolean(message.is_delivered),
            is_read: Boolean(message.is_read),
            created_at: message.created_at,
          },
        });

        if (delivered) {
          emitDeliveredReceipt(io, conversation.id, recipientId, currentUserId);
        }
      }

      return res.status(201).json({
        success: true,
        message: 'Gửi tin nhắn thành công',
        data: responseMessage,
      });
    } catch (saveError) {
      await transaction.rollback();
      throw saveError;
    }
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

    if (conversation.student_id !== currentUserId && conversation.landlord_id !== currentUserId) {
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
    const currentUserId = req.userId;
    const { conversationId } = req.params;

    if (!isPositiveInt(conversationId)) {
      return res.status(400).json({
        success: false,
        message: 'conversationId không hợp lệ',
      });
    }

    // 1. Xác minh cuộc trò chuyện và quyền tham gia
    const conversation = await Conversation.findByPk(conversationId);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy cuộc trò chuyện',
      });
    }

    if (conversation.student_id !== currentUserId && conversation.landlord_id !== currentUserId) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền đánh dấu đã đọc cho cuộc trò chuyện này',
      });
    }

    // 2. Cập nhật các tin nhắn do đối phương gửi mà chưa đọc/chưa nhận
    const [updatedCount] = await Message.update(
      { is_delivered: true, is_read: true },
      {
        where: {
          conversation_id: conversation.id,
          sender_id: { [Op.ne]: currentUserId },
          [Op.or]: [
            { is_read: false },
            { is_delivered: false },
          ],
        },
      }
    );

    // Realtime Synchronization với Socket.IO (Chỉ phát tán sau khi DB update thành công)
    const io = req.app.get('io');
    if (io) {
      const readPayload = {
        conversation_id: Number(conversation.id),
        read_by: Number(currentUserId),
        read_at: new Date().toISOString(),
      };

      const otherUserId = (Number(conversation.student_id) === Number(currentUserId))
        ? Number(conversation.landlord_id)
        : Number(conversation.student_id);

      io.to(`conversation_${conversation.id}`).emit('messages_read', readPayload);
      io.to(`user_${otherUserId}`).emit('messages_read', readPayload);

      if (updatedCount > 0) {
        io.to(`user_${currentUserId}`).emit('unread_count_updated', {
          conversation_id: Number(conversation.id),
          read_by: Number(currentUserId),
          updated_count: updatedCount,
        });
      }
    }

    return res.json({
      success: true,
      message: 'Đã cập nhật trạng thái đã đọc thành công',
      data: {
        conversation_id: conversation.id,
        updated_count: updatedCount,
      },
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
    const isLandlord = (req.user.role === 'LANDLORD');

    // 1. Tìm tất cả ID cuộc trò chuyện mà người dùng tham gia
    const conversationCondition = isLandlord
      ? { landlord_id: currentUserId }
      : { student_id: currentUserId };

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

module.exports = {
  createOrGetConversation,
  getConversations,
  getConversationDetail,
  sendMessage,
  getMessages,
  markMessagesAsRead,
  getTotalUnreadCount,
};
