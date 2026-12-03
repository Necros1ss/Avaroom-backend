const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { Conversation, Message } = require('../models');
const {
  isUserOnline,
  emitDeliveredReceipt,
  markConversationDelivered,
} = require('./deliveryHelper');

// In-memory Rate Limiting cho sự kiện gửi tin nhắn: tối đa 5 tin trong 2 giây (2000ms)
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW_MS = 2000;
const RATE_LIMIT_MAX_REQUESTS = 5;

const isRateLimited = (userId) => {
  const now = Date.now();
  const userTimestamps = rateLimitMap.get(userId) || [];

  // Lọc bỏ các timestamp quá hạn window
  const validTimestamps = userTimestamps.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);

  if (validTimestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitMap.set(userId, validTimestamps);
    return true;
  }

  validTimestamps.push(now);
  rateLimitMap.set(userId, validTimestamps);
  return false;
};

// Định kỳ dọn dẹp rateLimitMap mỗi 60 giây để tránh memory leak
setInterval(() => {
  const now = Date.now();
  for (const [userId, timestamps] of rateLimitMap.entries()) {
    const valid = timestamps.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
    if (valid.length === 0) {
      rateLimitMap.delete(userId);
    } else {
      rateLimitMap.set(userId, valid);
    }
  }
}, 60000).unref();

/**
 * Đăng ký các sự kiện Chat Socket.IO cho một client socket
 * @param {import('socket.io').Server} io 
 * @param {import('socket.io').Socket} socket 
 */
const registerChatHandlers = (io, socket) => {
  const currentUserId = socket.data.userId;

  /**
   * Helper an toàn gọi callback ack từ client
   */
  const safeAck = (ack, response) => {
    if (typeof ack === 'function') {
      try {
        ack(response);
      } catch (e) {
        console.error('❌ [Socket Ack Error]:', e);
      }
    }
  };

  /**
   * 1. EVENT: join_conversation
   * Client yêu cầu tham gia room của một cuộc hội thoại cụ thể
   * Payload: { conversation_id }
   */
  socket.on('join_conversation', async (payload, ack) => {
    try {
      if (!payload || !payload.conversation_id) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'Vui lòng cung cấp conversation_id hợp lệ',
        });
      }

      const conversationId = parseInt(payload.conversation_id, 10);
      if (isNaN(conversationId) || conversationId <= 0) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'conversation_id phải là số nguyên dương',
        });
      }

      // Xác minh cuộc trò chuyện và quyền tham gia (Anti-IDOR)
      const conversation = await Conversation.findByPk(conversationId);
      if (!conversation) {
        return safeAck(ack, {
          success: false,
          error: 'NOT_FOUND',
          message: 'Không tìm thấy cuộc trò chuyện',
        });
      }

      if (Number(conversation.student_id) !== Number(currentUserId) && Number(conversation.landlord_id) !== Number(currentUserId)) {
        return safeAck(ack, {
          success: false,
          error: 'FORBIDDEN',
          message: 'Bạn không có quyền tham gia cuộc trò chuyện này',
        });
      }

      const roomName = `conversation_${conversation.id}`;
      socket.join(roomName);

      return safeAck(ack, {
        success: true,
        data: {
          conversation_id: Number(conversation.id),
        },
      });
    } catch (error) {
      console.error('❌ [join_conversation Error]:', error);
      return safeAck(ack, {
        success: false,
        error: 'INTERNAL_ERROR',
        message: 'Lỗi máy chủ khi tham gia phòng trò chuyện',
      });
    }
  });

  /**
   * 2. EVENT: leave_conversation
   * Client rời khỏi room của cuộc trò chuyện
   * Payload: { conversation_id }
   */
  socket.on('leave_conversation', (payload, ack) => {
    try {
      if (!payload || !payload.conversation_id) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'Vui lòng cung cấp conversation_id',
        });
      }

      const conversationId = parseInt(payload.conversation_id, 10);
      if (!isNaN(conversationId) && conversationId > 0) {
        socket.leave(`conversation_${conversationId}`);
      }

      return safeAck(ack, {
        success: true,
        data: {
          conversation_id: conversationId,
        },
      });
    } catch (error) {
      console.error('❌ [leave_conversation Error]:', error);
      return safeAck(ack, {
        success: false,
        error: 'INTERNAL_ERROR',
        message: 'Lỗi khi rời phòng trò chuyện',
      });
    }
  });

  /**
   * 3. EVENT: send_message
   * Gửi tin nhắn qua Socket.IO (Authoritative Write Path)
   * Payload: { conversation_id, content }
   */
  socket.on('send_message', async (payload, ack) => {
    try {
      // 1. Kiểm tra Rate Limiting
      if (isRateLimited(currentUserId)) {
        return safeAck(ack, {
          success: false,
          error: 'RATE_LIMIT_EXCEEDED',
          message: 'Bạn đang gửi tin nhắn quá nhanh, vui lòng thử lại sau giây lát',
        });
      }

      if (!payload) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'Payload không hợp lệ',
        });
      }

      const { conversation_id, content } = payload;
      const conversationId = parseInt(conversation_id, 10);

      if (isNaN(conversationId) || conversationId <= 0) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'conversation_id không hợp lệ',
        });
      }

      if (!content || typeof content !== 'string' || content.trim().length === 0) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'Nội dung tin nhắn không được để trống',
        });
      }

      const trimmedContent = content.trim();
      if (trimmedContent.length > 2000) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'Nội dung tin nhắn tối đa 2000 ký tự',
        });
      }

      // 2. Xác minh cuộc trò chuyện tồn tại
      const conversation = await Conversation.findByPk(conversationId);
      if (!conversation) {
        return safeAck(ack, {
          success: false,
          error: 'NOT_FOUND',
          message: 'Không tìm thấy cuộc trò chuyện để gửi tin nhắn',
        });
      }

      // 3. Quyền gửi: Phải là student hoặc landlord của conversation
      if (Number(conversation.student_id) !== Number(currentUserId) && Number(conversation.landlord_id) !== Number(currentUserId)) {
        return safeAck(ack, {
          success: false,
          error: 'FORBIDDEN',
          message: 'Bạn không có quyền gửi tin nhắn trong cuộc trò chuyện này',
        });
      }

      // Xác định ID người nhận và kiểm tra đang online hay không để đánh dấu Đã nhận
      const recipientId = (Number(conversation.student_id) === Number(currentUserId))
        ? Number(conversation.landlord_id)
        : Number(conversation.student_id);
      const delivered = await isUserOnline(io, recipientId);

      // 4. Thực thi transaction lưu tin nhắn và cập nhật last_message_at
      const transaction = await sequelize.transaction();
      let createdMessage;
      try {
        createdMessage = await Message.create(
          {
            conversation_id: conversation.id,
            sender_id: currentUserId, // TUYỆT ĐỐI lấy từ socket.data.userId đã xác thực
            content: trimmedContent,
            is_delivered: delivered,
            is_read: false,
          },
          { transaction }
        );

        await conversation.update(
          { last_message_at: createdMessage.created_at },
          { transaction }
        );

        await transaction.commit();
      } catch (txError) {
        await transaction.rollback();
        console.error('❌ [send_message DB Transaction Error]:', txError);
        return safeAck(ack, {
          success: false,
          error: 'DATABASE_ERROR',
          message: 'Không thể lưu tin nhắn vào cơ sở dữ liệu',
        });
      }

      const responseMessage = {
        id: createdMessage.id,
        conversation_id: createdMessage.conversation_id,
        sender_id: createdMessage.sender_id,
        content: createdMessage.content,
        is_delivered: Boolean(createdMessage.is_delivered),
        is_read: Boolean(createdMessage.is_read),
        created_at: createdMessage.created_at,
      };

      // 5. Emit realtime events SAU KHI TRANSACTION COMMIT THÀNH CÔNG
      // Emit 'new_message' tới room conversation
      io.to(`conversation_${conversation.id}`).emit('new_message', responseMessage);

      // Emit 'conversation_updated' tới personal room của người nhận
      io.to(`user_${recipientId}`).emit('conversation_updated', {
        conversation_id: Number(conversation.id),
        last_message: {
          id: createdMessage.id,
          content: createdMessage.content,
          sender_id: createdMessage.sender_id,
          is_delivered: Boolean(createdMessage.is_delivered),
          is_read: Boolean(createdMessage.is_read),
          created_at: createdMessage.created_at,
        },
      });

      if (delivered) {
        emitDeliveredReceipt(io, conversation.id, recipientId, currentUserId);
      }

      // 6. Trả lời acknowledgement cho người gửi
      return safeAck(ack, {
        success: true,
        data: responseMessage,
      });
    } catch (error) {
      console.error('❌ [send_message Error]:', error);
      return safeAck(ack, {
        success: false,
        error: 'INTERNAL_ERROR',
        message: 'Lỗi máy chủ khi gửi tin nhắn',
      });
    }
  });

  /**
   * 4. EVENT: mark_read
   * Đánh dấu đã đọc các tin nhắn nhận được trong cuộc trò chuyện
   * Payload: { conversation_id }
   */
  socket.on('mark_read', async (payload, ack) => {
    try {
      if (!payload || !payload.conversation_id) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'Vui lòng cung cấp conversation_id',
        });
      }

      const conversationId = parseInt(payload.conversation_id, 10);
      if (isNaN(conversationId) || conversationId <= 0) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'conversation_id không hợp lệ',
        });
      }

      // Xác minh cuộc trò chuyện và quyền tham gia
      const conversation = await Conversation.findByPk(conversationId);
      if (!conversation) {
        return safeAck(ack, {
          success: false,
          error: 'NOT_FOUND',
          message: 'Không tìm thấy cuộc trò chuyện',
        });
      }

      if (Number(conversation.student_id) !== Number(currentUserId) && Number(conversation.landlord_id) !== Number(currentUserId)) {
        return safeAck(ack, {
          success: false,
          error: 'FORBIDDEN',
          message: 'Bạn không có quyền đánh dấu đã đọc cho cuộc trò chuyện này',
        });
      }

      // Cập nhật các tin do ĐỐI PHƯƠNG gửi mà chưa đọc (TUYỆT ĐỐI không đánh dấu tin của chính mình)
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

      const readPayload = {
        conversation_id: Number(conversation.id),
        read_by: Number(currentUserId),
        read_at: new Date().toISOString(),
      };

      const otherUserId = Number(conversation.student_id) === Number(currentUserId)
        ? Number(conversation.landlord_id)
        : Number(conversation.student_id);

      // Broadcast sự kiện 'messages_read' tới conversation room và personal room của đối phương
      io.to(`conversation_${conversation.id}`).emit('messages_read', readPayload);
      io.to(`user_${otherUserId}`).emit('messages_read', readPayload);

      // Cập nhật unread count cho chính người vừa đọc qua personal room
      if (updatedCount > 0) {
        io.to(`user_${currentUserId}`).emit('unread_count_updated', {
          conversation_id: Number(conversation.id),
          read_by: Number(currentUserId),
          updated_count: updatedCount,
        });
      }

      return safeAck(ack, {
        success: true,
        data: {
          conversation_id: Number(conversation.id),
          updated_count: updatedCount,
        },
      });
    } catch (error) {
      console.error('❌ [mark_read Error]:', error);
      return safeAck(ack, {
        success: false,
        error: 'INTERNAL_ERROR',
        message: 'Lỗi máy chủ khi cập nhật trạng thái đã đọc',
      });
    }
  });

  /**
   * 5. EVENT: mark_delivered
   * Client xác nhận đã nhận tin nhắn trong cuộc trò chuyện
   */
  socket.on('mark_delivered', async (payload, ack) => {
    try {
      const conversationId = payload ? parseInt(payload.conversation_id, 10) : NaN;
      if (isNaN(conversationId) || conversationId <= 0) {
        return safeAck(ack, { success: false, error: 'BAD_REQUEST' });
      }
      const conversation = await Conversation.findByPk(conversationId);
      if (!conversation) {
        return safeAck(ack, { success: false, error: 'NOT_FOUND' });
      }
      if (Number(conversation.student_id) !== Number(currentUserId)
          && Number(conversation.landlord_id) !== Number(currentUserId)) {
        return safeAck(ack, { success: false, error: 'FORBIDDEN' });
      }
      const updatedCount = await markConversationDelivered(io, conversation, currentUserId);
      return safeAck(ack, { success: true, data: { conversation_id: conversationId, updated_count: updatedCount } });
    } catch (error) {
      return safeAck(ack, { success: false, error: 'INTERNAL_ERROR' });
    }
  });

  socket.on('disconnect', (reason) => {
    // Client disconnect: Socket.IO tự động rời các room
  });
};

module.exports = registerChatHandlers;
