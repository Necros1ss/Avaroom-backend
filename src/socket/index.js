const { Server } = require('socket.io');
const env = require('../config/env');
const socketAuth = require('./socketAuth');
const registerChatHandlers = require('./chatHandler');
const { markUserPendingDelivered } = require('./deliveryHelper');

/**
 * Khởi tạo và cấu hình Socket.IO server gắn vào chung một HTTP server của Express
 * @param {import('http').Server} httpServer 
 * @returns {import('socket.io').Server}
 */
const initSocket = (httpServer) => {
  const corsOrigins = env.CORS_ORIGIN === '*'
    ? '*'
    : env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);

  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigins,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: corsOrigins !== '*',
    },
    pingTimeout: 20000,
    pingInterval: 25000,
    connectTimeout: 45000,
    transports: ['websocket', 'polling'],
  });

  // 1. Đăng ký Middleware xác thực JWT & phân quyền vai trò (STUDENT, LANDLORD)
  io.use(socketAuth);

  // 2. Đăng ký sự kiện kết nối
  io.on('connection', (socket) => {
    const userId = socket.data.userId;
    const userRole = socket.data.userRole;

    // Tự động tham gia personal room định danh user_<userId>
    const personalRoom = `user_${userId}`;
    socket.join(personalRoom);

    // Đánh dấu đã nhận các tin nhắn đang chờ ngay khi user kết nối online
    markUserPendingDelivered(io, userId);

    // Đăng ký các handler xử lý nghiệp vụ Chat
    registerChatHandlers(io, socket);

    socket.on('error', (err) => {
      console.error(`⚠️ [Socket Error - User ${userId}]:`, err.message);
    });
  });

  return io;
};

module.exports = initSocket;
