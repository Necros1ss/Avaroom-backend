const rateLimit = require('express-rate-limit');

// Giới hạn cho Đăng nhập: Tối đa 5 lần thử sai / 15 phút trên mỗi IP
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Bạn đã thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.',
  },
});

// Giới hạn cho Đăng ký: Tối đa 10 tài khoản / 1 giờ trên mỗi IP
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Quá nhiều yêu cầu đăng ký từ địa chỉ IP này. Vui lòng thử lại sau 1 giờ.',
  },
});

// Giới hạn cho Gửi tin nhắn chat: Tối đa 60 tin nhắn / 1 phút trên mỗi IP
const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Bạn gửi tin nhắn quá nhanh. Vui lòng thử lại sau ít giây.',
  },
});

// Giới hạn cho eKYC OCR: Tối đa 5 lần / 15 phút trên mỗi IP
const ekycLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Quá nhiều yêu cầu xác thực eKYC. Vui lòng thử lại sau 15 phút.',
  },
});

// Giới hạn cho Refresh Token: Tối đa 20 lần / 15 phút trên mỗi IP
const refreshTokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Quá nhiều yêu cầu làm mới phiên đăng nhập. Vui lòng thử lại sau.',
  },
});

// Giới hạn cho AI Recommendation: tối đa 20 lần / 15 phút trên mỗi tài khoản (tránh chặn nhầm Wi-Fi trường)
const aiRecommendationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => String(req.userId || req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Bạn đang làm mới đề xuất AI quá nhanh. Vui lòng thử lại sau ít phút.',
  },
});

module.exports = {
  loginLimiter,
  registerLimiter,
  messageLimiter,
  ekycLimiter,
  refreshTokenLimiter,
  aiRecommendationLimiter,
};