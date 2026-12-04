const { Op } = require('sequelize');
const { Conversation, Message } = require('../models');

/**
 * Kiểm tra user có đang kết nối Socket.IO hay không
 */
const isUserOnline = async (io, userId) => {
  if (!io || !userId) return false;
  try {
    const sockets = await io.in(`user_${Number(userId)}`).fetchSockets();
    return sockets.length > 0;
  } catch (err) {
    return false;
  }
};

/**
 * Phát sự kiện messages_delivered tới cả room conversation và personal room của người gửi
 */
const emitDeliveredReceipt = (io, conversationId, deliveredBy, senderId = null) => {
  if (!io || !conversationId) return;
  const payload = {
    conversation_id: Number(conversationId),
    delivered_by: Number(deliveredBy),
    delivered_at: new Date().toISOString(),
  };
  const emitter = io.to(`conversation_${Number(conversationId)}`);
  if (senderId) {
    emitter.to(`user_${Number(senderId)}`).emit('messages_delivered', payload);
  } else {
    emitter.emit('messages_delivered', payload);
  }
};

/**
 * Đánh dấu đã nhận cho toàn bộ tin nhắn đang chờ của một user trên tất cả hội thoại
 * (khi user kết nối socket hoặc tải danh sách cuộc trò chuyện)
 */
const markUserPendingDelivered = async (io, currentUserId) => {
  if (!currentUserId) return;
  try {
    const conversations = await Conversation.findAll({
      where: {
        [Op.or]: [
          { student_id: currentUserId },
          { landlord_id: currentUserId },
        ],
      },
      attributes: ['id', 'student_id', 'landlord_id'],
      raw: true,
    });

    if (conversations.length === 0) return;

    const convMap = new Map();
    conversations.forEach((c) => convMap.set(String(c.id), c));

    const pendingMessages = await Message.findAll({
      where: {
        conversation_id: { [Op.in]: conversations.map((c) => c.id) },
        sender_id: { [Op.ne]: currentUserId },
        is_delivered: false,
        is_read: false,
      },
      attributes: ['conversation_id'],
      group: ['conversation_id'],
      raw: true,
    });

    if (pendingMessages.length === 0) return;

    const affectedConvIds = pendingMessages.map((m) => m.conversation_id);
    await Message.update(
      { is_delivered: true },
      {
        where: {
          conversation_id: { [Op.in]: affectedConvIds },
          sender_id: { [Op.ne]: currentUserId },
          is_delivered: false,
          is_read: false,
        },
      }
    );

    if (io) {
      affectedConvIds.forEach((convId) => {
        const conv = convMap.get(String(convId));
        const senderId = conv
          ? (Number(conv.student_id) === Number(currentUserId) ? conv.landlord_id : conv.student_id)
          : null;
        emitDeliveredReceipt(io, convId, currentUserId, senderId);
      });
    }
  } catch (err) {
    console.error('❌ [markUserPendingDelivered Error]:', err.message);
  }
};

/**
 * Đánh dấu đã nhận cho tin nhắn trong một cuộc trò chuyện cụ thể
 */
const markConversationDelivered = async (io, conversation, currentUserId) => {
  if (!conversation || !currentUserId) return 0;
  const [updatedCount] = await Message.update(
    { is_delivered: true },
    {
      where: {
        conversation_id: conversation.id,
        sender_id: { [Op.ne]: currentUserId },
        is_delivered: false,
      },
    }
  );
  if (updatedCount > 0 && io) {
    const otherUserId = Number(conversation.student_id) === Number(currentUserId)
      ? conversation.landlord_id
      : conversation.student_id;
    emitDeliveredReceipt(io, conversation.id, currentUserId, otherUserId);
  }
  return updatedCount;
};

module.exports = {
  isUserOnline,
  emitDeliveredReceipt,
  markUserPendingDelivered,
  markConversationDelivered,
};
