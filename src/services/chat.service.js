const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { Conversation, Message } = require('../models');
const { isUserOnline, emitDeliveredReceipt } = require('../socket/deliveryHelper');
const { createNotification } = require('./notification.service');

const isPositiveInt = (val) => /^\d+$/.test(String(val)) && Number(val) > 0;

// shortcut: in-memory rate limit per Node process; move to Redis when running > 1 instance
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW_MS = 2000;
const RATE_LIMIT_MAX_REQUESTS = 5;

const isChatRateLimited = (userId) => {
  const key = String(userId);
  const now = Date.now();
  const valid = (rateLimitMap.get(key) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);

  if (valid.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitMap.set(key, valid);
    return true;
  }

  valid.push(now);
  rateLimitMap.set(key, valid);
  return false;
};

const clearChatRateLimit = () => rateLimitMap.clear();

setInterval(() => {
  const now = Date.now();
  for (const [key, timestamps] of rateLimitMap.entries()) {
    const valid = timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (valid.length === 0) rateLimitMap.delete(key);
    else rateLimitMap.set(key, valid);
  }
}, 60000).unref();

const isParticipant = (conversation, userId) =>
  Number(conversation.student_id) === Number(userId) ||
  Number(conversation.landlord_id) === Number(userId);

const getOtherParticipantId = (conversation, userId) =>
  Number(conversation.student_id) === Number(userId)
    ? Number(conversation.landlord_id)
    : Number(conversation.student_id);

const sendChatMessage = async ({ io, conversationId, senderId, content, messageType = 'TEXT', mediaUrl = null }) => {
  if (!isPositiveInt(conversationId)) {
    return { ok: false, status: 400, error: 'BAD_REQUEST', message: 'conversation_id không hợp lệ' };
  }
  const normalizedType = ['IMAGE', 'VIDEO'].includes(String(messageType || '').toUpperCase())
    ? String(messageType).toUpperCase()
    : 'TEXT';
  const cleanMediaUrl = typeof mediaUrl === 'string' && mediaUrl.trim().length > 0 ? mediaUrl.trim() : null;
  const trimmedContent = typeof content === 'string' ? content.trim() : '';

  if (normalizedType === 'TEXT' && trimmedContent.length === 0) {
    return { ok: false, status: 400, error: 'BAD_REQUEST', message: 'Nội dung tin nhắn không được để trống' };
  }
  if (normalizedType !== 'TEXT' && !cleanMediaUrl) {
    return { ok: false, status: 400, error: 'BAD_REQUEST', message: 'Thiếu đường dẫn tệp đính kèm' };
  }
  if (trimmedContent.length > 2000) {
    return { ok: false, status: 400, error: 'BAD_REQUEST', message: 'Nội dung tin nhắn tối đa 2000 ký tự' };
  }

  const conversation = await Conversation.findByPk(Number(conversationId));
  if (!conversation) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Không tìm thấy cuộc trò chuyện để gửi tin nhắn' };
  }
  if (!isParticipant(conversation, senderId)) {
    return { ok: false, status: 403, error: 'FORBIDDEN', message: 'Bạn không có quyền gửi tin nhắn trong cuộc trò chuyện này' };
  }

  const recipientId = getOtherParticipantId(conversation, senderId);
  const delivered = await isUserOnline(io, recipientId);

  const transaction = await sequelize.transaction();
  let createdMessage;
  try {
    createdMessage = await Message.create(
      {
        conversation_id: conversation.id,
        sender_id: senderId,
        content: trimmedContent,
        message_type: normalizedType,
        media_url: cleanMediaUrl,
        is_delivered: delivered,
        is_read: false,
      },
      { transaction }
    );
    await conversation.update({ last_message_at: createdMessage.created_at }, { transaction });
    await transaction.commit();
  } catch (txError) {
    await transaction.rollback();
    console.error('❌ [sendChatMessage DB Transaction Error]:', txError);
    return { ok: false, status: 500, error: 'DATABASE_ERROR', message: 'Không thể lưu tin nhắn vào cơ sở dữ liệu' };
  }

  const { resolveImageUrl } = require('../controllers/room.controller');
  const resolvedMedia = createdMessage.media_url ? resolveImageUrl(createdMessage.media_url) : null;
  const previewText = trimmedContent || (normalizedType === 'VIDEO' ? '[Video]' : normalizedType === 'IMAGE' ? '[Hình ảnh]' : '');

  const messagePayload = {
    id: createdMessage.id,
    conversation_id: createdMessage.conversation_id,
    sender_id: createdMessage.sender_id,
    content: createdMessage.content,
    message_type: createdMessage.message_type || 'TEXT',
    media_url: resolvedMedia,
    is_delivered: Boolean(createdMessage.is_delivered),
    is_read: Boolean(createdMessage.is_read),
    created_at: createdMessage.created_at,
  };

  if (io) {
    io.to(`conversation_${conversation.id}`).emit('new_message', messagePayload);
    io.to(`user_${recipientId}`).to(`user_${Number(senderId)}`).emit('conversation_updated', {
      conversation_id: Number(conversation.id),
      last_message: {
        id: createdMessage.id,
        content: previewText,
        message_type: createdMessage.message_type || 'TEXT',
        media_url: resolvedMedia,
        sender_id: createdMessage.sender_id,
        is_delivered: Boolean(createdMessage.is_delivered),
        is_read: Boolean(createdMessage.is_read),
        created_at: createdMessage.created_at,
      },
    });
    if (delivered) {
      emitDeliveredReceipt(io, conversation.id, recipientId, senderId);
    }
  }

  if (!delivered) {
    createNotification({
      userId: recipientId,
      title: 'Tin nhắn mới',
      body: trimmedContent.slice(0, 120),
      type: 'CHAT_MESSAGE',
      referenceId: conversation.id,
      referenceType: 'CONVERSATION',
    });
  }

  return { ok: true, data: messagePayload };
};

const markConversationRead = async ({ io, conversationId, userId }) => {
  if (!isPositiveInt(conversationId)) {
    return { ok: false, status: 400, error: 'BAD_REQUEST', message: 'conversation_id không hợp lệ' };
  }

  const conversation = await Conversation.findByPk(Number(conversationId));
  if (!conversation) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Không tìm thấy cuộc trò chuyện' };
  }
  if (!isParticipant(conversation, userId)) {
    return { ok: false, status: 403, error: 'FORBIDDEN', message: 'Bạn không có quyền đánh dấu đã đọc cho cuộc trò chuyện này' };
  }

  const [updatedCount] = await Message.update(
    { is_delivered: true, is_read: true },
    {
      where: {
        conversation_id: conversation.id,
        sender_id: { [Op.ne]: userId },
        [Op.or]: [{ is_read: false }, { is_delivered: false }],
      },
    }
  );

  if (io) {
    const readPayload = {
      conversation_id: Number(conversation.id),
      read_by: Number(userId),
      read_at: new Date().toISOString(),
    };
    const otherUserId = getOtherParticipantId(conversation, userId);
    io.to(`conversation_${conversation.id}`).to(`user_${otherUserId}`).emit('messages_read', readPayload);

    if (updatedCount > 0) {
      io.to(`user_${Number(userId)}`).emit('unread_count_updated', {
        conversation_id: Number(conversation.id),
        read_by: Number(userId),
        updated_count: updatedCount,
      });
    }
  }

  return {
    ok: true,
    data: {
      conversation_id: Number(conversation.id),
      updated_count: updatedCount,
    },
  };
};

module.exports = {
  isPositiveInt,
  isChatRateLimited,
  clearChatRateLimit,
  isParticipant,
  sendChatMessage,
  markConversationRead,
};
