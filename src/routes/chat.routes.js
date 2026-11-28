const express = require('express');
const router = express.Router();
const { auth, authorize } = require('../middleware/auth.middleware');
const { messageLimiter } = require('../middleware/rateLimiter');
const {
  createConversation,
  getMyConversations,
  getMessages,
  sendMessage,
  markConversationRead,
} = require('../controllers/chat.controller');

// Tất cả endpoint chat đều yêu cầu đăng nhập (cả STUDENT và LANDLORD)
router.use(auth, authorize('STUDENT', 'LANDLORD'));

// Danh sách & tạo cuộc trò chuyện
router.get('/conversations', getMyConversations);     // GET  /api/chat/conversations
router.post('/conversations', createConversation);    // POST /api/chat/conversations

// Tin nhắn & đánh dấu đã đọc trong một cuộc trò chuyện
router.get('/conversations/:id/messages', getMessages);           // GET   /api/chat/conversations/:id/messages
router.post('/conversations/:id/messages', messageLimiter, sendMessage); // POST /api/chat/conversations/:id/messages
router.patch('/conversations/:id/read', markConversationRead);   // PATCH /api/chat/conversations/:id/read

module.exports = router;