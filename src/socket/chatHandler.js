const { Conversation } = require('../models');
const { markConversationDelivered } = require('./deliveryHelper');
const {
  isPositiveInt,
  isChatRateLimited,
  isParticipant,
  sendChatMessage,
  markConversationRead,
} = require('../services/chat.service');

/**
 * Đăng ký các sự kiện Chat Socket.IO cho một client socket
 * @param {import('socket.io').Server} io
 * @param {import('socket.io').Socket} socket
 */
const registerChatHandlers = (io, socket) => {
  const currentUserId = socket.data.userId;

  const safeAck = (ack, response) => {
    if (typeof ack === 'function') {
      try {
        ack(response);
      } catch (e) {
        console.error('❌ [Socket Ack Error]:', e);
      }
    }
  };

  socket.on('join_conversation', async (payload, ack) => {
    try {
      if (!payload || !isPositiveInt(payload.conversation_id)) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'conversation_id phải là số nguyên dương',
        });
      }

      const conversation = await Conversation.findByPk(Number(payload.conversation_id));
      if (!conversation) {
        return safeAck(ack, {
          success: false,
          error: 'NOT_FOUND',
          message: 'Không tìm thấy cuộc trò chuyện',
        });
      }

      if (!isParticipant(conversation, currentUserId)) {
        return safeAck(ack, {
          success: false,
          error: 'FORBIDDEN',
          message: 'Bạn không có quyền tham gia cuộc trò chuyện này',
        });
      }

      socket.join(`conversation_${conversation.id}`);
      return safeAck(ack, {
        success: true,
        data: { conversation_id: Number(conversation.id) },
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

  socket.on('leave_conversation', (payload, ack) => {
    try {
      if (!payload || !isPositiveInt(payload.conversation_id)) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'Vui lòng cung cấp conversation_id hợp lệ',
        });
      }

      const conversationId = Number(payload.conversation_id);
      socket.leave(`conversation_${conversationId}`);
      return safeAck(ack, {
        success: true,
        data: { conversation_id: conversationId },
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

  socket.on('send_message', async (payload, ack) => {
    try {
      if (isChatRateLimited(currentUserId)) {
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

      const result = await sendChatMessage({
        io,
        conversationId: payload.conversation_id,
        senderId: currentUserId,
        content: payload.content,
      });

      if (!result.ok) {
        return safeAck(ack, {
          success: false,
          error: result.error,
          message: result.message,
        });
      }

      return safeAck(ack, {
        success: true,
        data: result.data,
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

  socket.on('mark_read', async (payload, ack) => {
    try {
      const result = await markConversationRead({
        io,
        conversationId: payload?.conversation_id,
        userId: currentUserId,
      });

      if (!result.ok) {
        return safeAck(ack, {
          success: false,
          error: result.error,
          message: result.message,
        });
      }

      return safeAck(ack, {
        success: true,
        data: result.data,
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

  socket.on('mark_delivered', async (payload, ack) => {
    try {
      if (!payload || !isPositiveInt(payload.conversation_id)) {
        return safeAck(ack, {
          success: false,
          error: 'BAD_REQUEST',
          message: 'conversation_id không hợp lệ',
        });
      }

      const conversationId = Number(payload.conversation_id);
      const conversation = await Conversation.findByPk(conversationId);
      if (!conversation) {
        return safeAck(ack, {
          success: false,
          error: 'NOT_FOUND',
          message: 'Không tìm thấy cuộc trò chuyện',
        });
      }

      if (!isParticipant(conversation, currentUserId)) {
        return safeAck(ack, {
          success: false,
          error: 'FORBIDDEN',
          message: 'Bạn không có quyền truy cập cuộc trò chuyện này',
        });
      }

      const updatedCount = await markConversationDelivered(io, conversation, currentUserId);
      return safeAck(ack, {
        success: true,
        data: { conversation_id: conversationId, updated_count: updatedCount },
      });
    } catch (error) {
      console.error('❌ [mark_delivered Error]:', error);
      return safeAck(ack, {
        success: false,
        error: 'INTERNAL_ERROR',
        message: 'Lỗi máy chủ khi cập nhật trạng thái đã nhận',
      });
    }
  });

  socket.on('disconnect', () => {
    // Socket.IO tự động rời các room khi disconnect
  });
};

module.exports = registerChatHandlers;
