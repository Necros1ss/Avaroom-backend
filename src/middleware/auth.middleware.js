const jwt = require('jsonwebtoken');
const User = require('../models/User');
const env = require('../config/env');


/**
 * Middleware xác thực Bearer JWT token
 */
const auth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Vui lòng đăng nhập để tiếp tục (Thiếu Bearer Token)',
      });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, env.JWT_SECRET);

    const user = await User.findByPk(decoded.id);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Token không hợp lệ hoặc người dùng không còn tồn tại',
      });
    }

    if (user.status !== 'ACTIVE') {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản của bạn hiện đang bị khóa hoặc chưa kích hoạt',
      });
    }

    if ((decoded.v ?? 0) !== (user.token_version ?? 0)) {
      return res.status(401).json({
        success: false,
        message: 'Phiên đăng nhập đã bị thu hồi, vui lòng đăng nhập lại',
      });
    }

    req.user = user;
    req.userId = user.id;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        message: 'Token không hợp lệ',
      });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại hoặc làm mới token',
      });
    }
    next(error);
  }
};

/**
 * Middleware xác thực tùy chọn: nếu có Bearer token hợp lệ thì gắn req.user/req.userId,
 * ngược lại vẫn cho qua để route public hoạt động bình thường.
 */
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next();
    }
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, env.JWT_SECRET);
    const user = await User.findByPk(decoded.id);
    if (user && user.status === 'ACTIVE' && (decoded.v ?? 0) === (user.token_version ?? 0)) {
      req.user = user;
      req.userId = user.id;
    }
  } catch (_) {
    // Bỏ qua token lỗi/hết hạn trên endpoint public
  }
  next();
};

/**
 * Middleware phân quyền (Role-based access control)
 * @param {...string} roles - Ví dụ: 'STUDENT', 'LANDLORD', 'ADMIN'
 */
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Yêu cầu đăng nhập',
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Bạn không có quyền thực hiện hành động này. Yêu cầu quyền: ${roles.join(', ')}`,
      });
    }

    next();
  };
};

/**
 * Middleware đặc biệt cho eKYC:
 * Nhận diện JWT token của người dùng, nhưng cho phép tài khoản trạng thái 'INACTIVE'
 * đi tiếp để hoàn tất bước chụp ảnh CCCD.
 */
const authForEkyc = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Vui lòng đăng nhập để tiếp tục (Thiếu Bearer Token)',
      });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, env.JWT_SECRET);

    const user = await User.findByPk(decoded.id);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Token không hợp lệ hoặc người dùng không còn tồn tại',
      });
    }

    // Chỉ chặn nếu tài khoản bị khóa hoặc xóa hoàn toàn
    if (user.status === 'SUSPENDED' || user.status === 'DELETED') {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản của bạn hiện đang bị khóa hoặc ngưng hoạt động',
      });
    }

    if ((decoded.v ?? 0) !== (user.token_version ?? 0)) {
      return res.status(401).json({
        success: false,
        message: 'Phiên đăng nhập đã bị thu hồi, vui lòng đăng nhập lại',
      });
    }

    // Đảm bảo đúng role LANDLORD mới được vào
    if (user.role !== 'LANDLORD') {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền thực hiện hành động này. Yêu cầu quyền: LANDLORD',
      });
    }

    req.user = user;
    req.userId = user.id;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        message: 'Token không hợp lệ',
      });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại hoặc làm mới token',
      });
    }
    next(error);
  }
};

module.exports = { auth, optionalAuth, authorize, authForEkyc };
