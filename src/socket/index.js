const { Server } = require('socket.io');
const socketAuth = require('./socketAuth');
const registerChatHandlers = require('./chatHandler');

/**
 * Khởi tạo và cấu hình Socket.IO server gắn vào chung một HTTP server của Express
 * @param {import('http').Server} httpServer 
 * @returns {import('socket.io').Server}
 */
const initSocket = (httpServer) => {
  const io = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: true,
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

    // Đăng ký các handler xử lý nghiệp vụ Chat
    registerChatHandlers(io, socket);

    socket.on('error', (err) => {
      console.error(`⚠️ [Socket Error - User ${userId}]:`, err.message);
    });
  });

  return io;
};

module.exports = initSocket;
