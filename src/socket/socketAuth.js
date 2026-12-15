const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { User } = require('../models');

/**
 * Socket.IO Authentication Middleware
 * 
 * 1. Đọc JWT token từ handshake.auth.token hoặc header Authorization (Bearer).
 * 2. Xác thực tính hợp lệ và thời hạn của JWT token.
 * 3. Kiểm tra User tồn tại trong DB và trạng thái ACTIVE.
 * 4. Phân quyền: CHỈ cho phép STUDENT và LANDLORD kết nối.
 *    Tuyệt đối từ chối ADMIN và mọi vai trò khác.
 * 5. Gắn thông tin định danh vào socket.data (userId, userRole).
 */
const socketAuth = async (socket, next) => {
  try {
    let token = socket.handshake.auth?.token;

    // Hỗ trợ fallback Bearer header nếu client gửi qua headers.authorization
    if (!token && socket.handshake.headers?.authorization) {
      const authHeader = socket.handshake.headers.authorization;
      if (authHeader.startsWith('Bearer ')) {
        token = authHeader.split(' ')[1];
      }
    }

    if (!token) {
      const err = new Error('Authentication error: Missing token');
      err.data = { code: 'UNAUTHORIZED', message: 'Vui lòng cung cấp JWT token để kết nối' };
      return next(err);
    }

    // Xác thực JWT token
    let decoded;
    try {
      decoded = jwt.verify(token, env.JWT_SECRET);
    } catch (jwtErr) {
      if (jwtErr.name === 'TokenExpiredError') {
        const err = new Error('Authentication error: Token expired');
        err.data = { code: 'TOKEN_EXPIRED', message: 'Phiên đăng nhập đã hết hạn' };
        return next(err);
      }
      const err = new Error('Authentication error: Invalid token');
      err.data = { code: 'INVALID_TOKEN', message: 'Token không hợp lệ' };
      return next(err);
    }

    if (!decoded || !decoded.id) {
      const err = new Error('Authentication error: Invalid token payload');
      err.data = { code: 'INVALID_TOKEN', message: 'Payload của token không hợp lệ' };
      return next(err);
    }

    // Truy vấn thông tin người dùng từ cơ sở dữ liệu
    const user = await User.findByPk(decoded.id, {
      attributes: ['id', 'email', 'full_name', 'role', 'status', 'token_version'],
    });

    if (!user) {
      const err = new Error('Authentication error: User not found');
      err.data = { code: 'USER_NOT_FOUND', message: 'Người dùng không tồn tại' };
      return next(err);
    }

    if (user.status !== 'ACTIVE') {
      const err = new Error('Authentication error: Account is not active');
      err.data = { code: 'ACCOUNT_INACTIVE', message: 'Tài khoản chưa được kích hoạt hoặc đang bị khóa' };
      return next(err);
    }

    if ((decoded.v ?? 0) !== (user.token_version ?? 0)) {
      const err = new Error('Authentication error: Token revoked');
      err.data = { code: 'INVALID_TOKEN', message: 'Phiên đăng nhập đã bị thu hồi' };
      return next(err);
    }

    // Phân quyền chặt chẽ: Chỉ STUDENT và LANDLORD được phép kết nối Chat Realtime
    // ADMIN và các vai trò khác bị từ chối kết nối
    if (user.role !== 'STUDENT' && user.role !== 'LANDLORD') {
      const err = new Error(`Authorization error: Access denied for role ${user.role}`);
      err.data = { code: 'FORBIDDEN', message: 'Vai trò của bạn không có quyền truy cập hệ thống chat' };
      return next(err);
    }

    // Lưu định danh đã xác thực vào socket.data
    socket.data.userId = user.id;
    socket.data.userRole = user.role;
    socket.data.user = {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
    };

    next();
  } catch (error) {
    console.error('❌ [SocketAuth Error]:', error);
    const err = new Error('Authentication error: Internal server error');
    err.data = { code: 'INTERNAL_ERROR', message: 'Lỗi xác thực hệ thống' };
    next(err);
  }
};

module.exports = socketAuth;
