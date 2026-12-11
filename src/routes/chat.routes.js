const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const router = express.Router();
const { auth, authorize } = require('../middleware/auth.middleware');
const {
  createOrGetConversation,
  getConversations,
  getConversationDetail,
  sendMessage,
  uploadChatMedia,
  getMessages,
  markMessagesAsRead,
  getTotalUnreadCount,
} = require('../controllers/chat.controller');

const chatUploadDir = path.join(__dirname, '../../uploads/chat');
const ensureChatUploadDir = () => {
  if (!fs.existsSync(chatUploadDir)) {
    fs.mkdirSync(chatUploadDir, { recursive: true });
  }
};
const chatUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      try {
        ensureChatUploadDir();
        cb(null, chatUploadDir);
      } catch (err) {
        cb(err);
      }
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
      cb(null, `chat_${req.userId || 'u'}_${Date.now()}_${Math.round(Math.random() * 1e6)}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = file.mimetype && (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/'));
    cb(ok ? null : new Error('Chỉ hỗ trợ tệp ảnh hoặc video'), ok);
  },
});

// Tất cả các API Chat đều yêu cầu Bearer JWT và vai trò STUDENT hoặc LANDLORD
router.use(auth, authorize('STUDENT', 'LANDLORD'));

// ─── Group C: Unread Count ──────────────────────────────────────────────────
// Đặt trước /conversations/:conversationId để tránh param matching
router.get('/unread-count', getTotalUnreadCount);

// ─── Group A: Conversation APIs ─────────────────────────────────────────────
// Khởi tạo hoặc lấy cuộc trò chuyện (Chỉ STUDENT được khởi tạo)
router.post('/conversations', createOrGetConversation);

// Lấy danh sách cuộc trò chuyện của người dùng hiện tại (STUDENT / LANDLORD)
router.get('/conversations', getConversations);

// Lấy chi tiết một cuộc trò chuyện
router.get('/conversations/:conversationId', getConversationDetail);

const { isChatRateLimited } = require('../services/chat.service');

// Rate limit gửi tin nhắn qua HTTP dùng chung với Socket.IO: tối đa 5 tin / 2 giây mỗi user
const sendMessageRateLimit = (req, res, next) => {
  if (isChatRateLimited(req.userId)) {
    return res.status(429).json({
      success: false,
      message: 'Bạn đang gửi tin nhắn quá nhanh, vui lòng thử lại sau giây lát',
    });
  }
  next();
};

// Upload ảnh/video đính kèm trong chat
router.post('/upload-media', chatUpload.single('file'), uploadChatMedia);

// ─── Group B: Message APIs ──────────────────────────────────────────────────
// Gửi tin nhắn mới vào cuộc trò chuyện (STUDENT / LANDLORD)
router.post('/conversations/:conversationId/messages', sendMessageRateLimit, sendMessage);

// Lấy lịch sử tin nhắn của cuộc trò chuyện (Phân trang)
router.get('/conversations/:conversationId/messages', getMessages);

// Đánh dấu tin nhắn trong cuộc trò chuyện là đã đọc
router.patch('/conversations/:conversationId/read', markMessagesAsRead);

module.exports = router;
