const env = require('../config/env');

/**
 * Middleware xử lý lỗi toàn cục (Sequelize + Express)
 */
const errorHandler = (err, req, res, next) => {
  let error = {
    statusCode: err.statusCode || 500,
    message: err.message || 'Lỗi máy chủ nội bộ',
  };

  // Sequelize Unique Constraint Error (Trùng email,...)
  if (err.name === 'SequelizeUniqueConstraintError') {
    error.statusCode = 409;
    error.message = err.errors.map((e) => `${e.path} "${e.value}" đã được sử dụng`).join(', ');
  }

  // Sequelize Validation Error
  if (err.name === 'SequelizeValidationError') {
    error.statusCode = 400;
    error.message = err.errors.map((e) => e.message).join(', ');
  }

  // JWT Errors
  if (err.name === 'JsonWebTokenError') {
    error.statusCode = 401;
    error.message = 'Token không hợp lệ';
  }

  if (err.name === 'TokenExpiredError') {
    error.statusCode = 401;
    error.message = 'Token đã hết hạn. Vui lòng đăng nhập lại';
  }

  // Sequelize Foreign Key Constraint Error (Xóa bản ghi đang được tham chiếu)
  if (err.name === 'SequelizeForeignKeyConstraintError') {
    error.statusCode = 409;
    error.message = 'Không thể thực hiện vì dữ liệu đang được liên kết với mục khác';
  }

  // Multer Errors (Upload file)
  if (err.name === 'MulterError') {
    error.statusCode = 400;
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      error.message = `Tên trường file không hợp lệ (${err.field || 'Unexpected file field'}).`;
    } else if (err.code === 'LIMIT_FILE_SIZE') {
      error.message = 'Dung lượng file vượt quá giới hạn tối đa cho phép.';
    } else {
      error.message = `Lỗi tải tệp lên: ${err.message}`;
    }
  }

  if (error.statusCode >= 500 || env.NODE_ENV === 'development') {
    console.error('❌ Error Log:', err);
  }

  const responseMessage = (error.statusCode >= 500 && env.NODE_ENV === 'production')
    ? 'Lỗi máy chủ nội bộ'
    : error.message;

  res.status(error.statusCode).json({
    success: false,
    message: responseMessage,
    ...(error.errors && { errors: error.errors }),
    ...(env.NODE_ENV === 'development' && { stack: err.stack }),
  });
};

const notFound = (req, res, next) => {
  res.status(404).json({
    success: false,
    message: `Không tìm thấy route: ${req.method} ${req.originalUrl}`,
  });
};

module.exports = { errorHandler, notFound };
