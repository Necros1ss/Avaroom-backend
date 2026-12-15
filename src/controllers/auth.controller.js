const crypto = require('crypto');
const { validationResult, body } = require('express-validator');
const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const env = require('../config/env');
const { sequelize } = require('../config/database');
const StudentUser = require('../models/StudentUser');
const LandlordUser = require('../models/LandlordUser');
const PasswordResetOtp = require('../models/PasswordResetOTP');
const DeviceToken = require('../models/DeviceToken');
const Room = require('../models/Room');
const RoommatePost = require('../models/RoommatePost');
const { sendOtpMail } = require('../services/mail.service');

// Giới hạn tối đa 5 lần nhập sai OTP 
const OTP_MAX_ATTEMPTS = 5;

const issueAndSendOtp = async (email, transaction = null, purpose = 'RESET_PASSWORD') => {
  const otpCode = crypto.randomInt(100000, 1000000).toString();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await PasswordResetOtp.update(
    { is_used: true },
    { where: { email, is_used: false }, transaction }
  );
  await PasswordResetOtp.create(
    { email, otp_code: otpCode, expires_at: expiresAt, is_used: false },
    { transaction }
  );
  await sendOtpMail(email, otpCode, purpose);
};

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const parseDurationMs = (str, fallbackMs) => {
  const match = /^(\d+)\s*([smhd])$/i.exec(String(str || '').trim());
  if (!match) return fallbackMs;
  const unit = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2].toLowerCase()];
  return Number(match[1]) * unit;
};

const issueTokens = async (user, deviceInfo, transaction = null) => {
  const accessToken = user.generateAccessToken();
  const refreshTokenString = crypto.randomBytes(40).toString('hex');
  const expiresAt = new Date(
    Date.now() + parseDurationMs(env.REFRESH_TOKEN_EXPIRES_IN, 7 * 86_400_000)
  );

  await RefreshToken.create(
    {
      user_id: user.id,
      token: hashToken(refreshTokenString),
      device_info: deviceInfo || 'Unknown Device',
      expires_at: expiresAt,
    },
    { transaction }
  );

  return {
    access_token: accessToken,
    refresh_token: refreshTokenString,
    token_type: 'Bearer',
    expires_in: env.JWT_EXPIRES_IN,
  };
};

const register = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Dữ liệu không hợp lệ',
        errors: errors.array().map((e) => e.msg),
      });
    }

    const { email, password, full_name, phone_number, role, address } = req.body;
    const userRole = role === 'LANDLORD' ? 'LANDLORD' : 'STUDENT';

    // Kiểm tra xem email đã tồn tại hay chưa
    let user = await User.findOne({
      where: { email },
      include: [{ model: LandlordUser, as: 'landlordProfile' }],
      transaction,
    });

    if (user) {
      if (user.status === 'SUSPENDED' || user.status === 'DELETED') {
        await transaction.rollback();
        return res.status(403).json({
          success: false,
          message: 'Tài khoản của bạn hiện đang bị khóa hoặc ngưng hoạt động',
        });
      }

      const isStudentComplete = user.role === 'STUDENT' && user.status === 'ACTIVE';
      const isLandlordComplete = user.role === 'LANDLORD' && user.status === 'ACTIVE' && user.landlordProfile?.identity_card_number;

      if (isStudentComplete || isLandlordComplete || user.role === 'ADMIN') {
        await transaction.rollback();
        return res.status(409).json({
          success: false,
          message: 'Email này đã được sử dụng trong hệ thống',
        });
      }

      if (user.role !== userRole) {
        await transaction.rollback();
        return res.status(409).json({
          success: false,
          message: 'Email này đã được đăng ký với vai trò khác',
        });
      }

      // Chưa hoàn tất đăng ký: chỉ gửi lại OTP, không ghi đè mật khẩu hay vai trò khi chưa xác thực
      await issueAndSendOtp(email, transaction, 'REGISTER');
      await transaction.commit();

      return res.status(200).json({
        success: true,
        message: 'Mã xác thực OTP đã được gửi lại đến email của bạn',
        data: {
          email: user.email,
          role: user.role,
        },
      });
    } else {
      // Kiểm tra số điện thoại nếu user mới
      if (phone_number) {
        const existingPhone = await User.findOne({
          where: { phone_number },
          include: [{ model: LandlordUser, as: 'landlordProfile' }],
          transaction,
        });

        if (existingPhone) {
          const isPhoneStudentComplete = existingPhone.role === 'STUDENT' && existingPhone.status === 'ACTIVE';
          const isPhoneLandlordComplete = existingPhone.role === 'LANDLORD' && existingPhone.status === 'ACTIVE' && existingPhone.landlordProfile?.identity_card_number;

          if (isPhoneStudentComplete || isPhoneLandlordComplete) {
            await transaction.rollback();
            return res.status(409).json({
              success: false,
              message: 'Số điện thoại này đã được sử dụng trong hệ thống',
            });
          }
        }
      }

      // Tạo user mới với status INACTIVE
      user = await User.create({
        email,
        password_hash: password,
        full_name,
        phone_number: phone_number || null,
        role: userRole,
        status: 'INACTIVE',
      }, { transaction });

      if (userRole === 'STUDENT') {
        await StudentUser.create({
          user_id: user.id,
        }, { transaction });
      } else if (userRole === 'LANDLORD') {
        await LandlordUser.create({
          user_id: user.id,
          phone_number: phone_number || null,
          contact_address: address || null,
        }, { transaction });
      }
    }

    // Sinh và gửi mã OTP
    await issueAndSendOtp(email, transaction, 'REGISTER');

    await transaction.commit();

    return res.status(200).json({
      success: true,
      message: 'Mã xác thực OTP đã được gửi đến email của bạn',
      data: {
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    next(error);
  }
};

/**
 * Đăng nhập hệ thống
 * POST /api/auth/login
 */
const login = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Dữ liệu không hợp lệ',
        errors: errors.array().map((e) => e.msg),
      });
    }

    const { email, password } = req.body;

    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác',
      });
    }

    if (user.status === 'SUSPENDED' || user.status === 'DELETED') {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản của bạn hiện đang bị khóa hoặc ngưng hoạt động',
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác',
      });
    }

    let requiresEkyc = false;
    if (user.status !== 'ACTIVE') {
      const canResumeLandlordEkyc =
        user.status === 'INACTIVE' &&
        user.role === 'LANDLORD' &&
        Boolean(await RefreshToken.findOne({ where: { user_id: user.id }, attributes: ['id'] }));

      if (!canResumeLandlordEkyc) {
        return res.status(403).json({
          success: false,
          message: 'Tài khoản chưa được kích hoạt. Vui lòng xác thực OTP trước khi đăng nhập.',
        });
      }
      requiresEkyc = true;
    }

    // Sinh access token & refresh token
    const tokens = await issueTokens(user, req.headers['user-agent']);

    res.json({
      success: true,
      message: requiresEkyc ? 'Vui lòng hoàn tất xác thực CCCD (eKYC)' : 'Đăng nhập thành công',
      data: {
        user,
        tokens,
        requires_ekyc: requiresEkyc,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Làm mới Access Token thông qua Refresh Token
 * POST /api/auth/refresh-token
 */
const refreshToken = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const { refresh_token } = req.body || {};
    if (!refresh_token) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp refresh_token',
      });
    }

    const storedToken = await RefreshToken.findOne({
      where: {
        token: hashToken(refresh_token),
        is_revoked: false,
      },
      include: [{ model: User, as: 'user', required: true }],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!storedToken || new Date() > new Date(storedToken.expires_at)) {
      await transaction.rollback();
      return res.status(401).json({
        success: false,
        message: 'Refresh token không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
      });
    }

    const user = storedToken.user;
    if (!user || user.status !== 'ACTIVE') {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        message: 'Tài khoản không hợp lệ hoặc đã bị khóa.',
      });
    }

    // Refresh Token Rotation: thu hồi token cũ và cấp cặp token mới
    await storedToken.update({ is_revoked: true }, { transaction });
    const tokens = await issueTokens(user, req.headers['user-agent'], transaction);
    await transaction.commit();

    res.json({
      success: true,
      message: 'Làm mới token thành công',
      data: tokens,
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    next(error);
  }
};

/**
 * Đăng xuất và thu hồi Refresh Token
 * POST /api/auth/logout
 */
const logout = async (req, res, next) => {
  try {
    const { refresh_token, fcm_token } = req.body || {};
    const where = refresh_token
      ? { token: hashToken(refresh_token), user_id: req.userId }
      : { user_id: req.userId, is_revoked: false };

    await RefreshToken.update({ is_revoked: true }, { where });
    if (!refresh_token) {
      await User.increment('token_version', { where: { id: req.userId } });
    }
    await DeviceToken.destroy({
      where: fcm_token
        ? { user_id: req.userId, fcm_token: String(fcm_token).trim() }
        : { user_id: req.userId },
    });

    res.json({
      success: true,
      message: 'Đăng xuất thành công',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Xóa (ẩn danh hóa) tài khoản hiện tại theo quy định Google Play
 * DELETE /api/auth/me
 */
const deleteAccount = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const user = await User.findByPk(req.userId, { transaction });
    if (!user || user.status === 'DELETED') {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Tài khoản không tồn tại hoặc đã bị xóa',
      });
    }

    user.email = `deleted_${user.id}_${Date.now()}@deleted.avaroom.local`;
    user.phone_number = null;
    user.full_name = 'Người dùng đã xóa';
    user.avatar_url = null;
    user.status = 'DELETED';
    user.token_version = (user.token_version || 0) + 1;
    await user.save({ transaction });

    await RefreshToken.update(
      { is_revoked: true },
      { where: { user_id: user.id }, transaction }
    );
    await DeviceToken.destroy({
      where: { user_id: user.id },
      transaction,
    });

    if (user.role === 'LANDLORD') {
      await Room.update(
        { room_status: 'HIDDEN' },
        { where: { landlord_id: user.id }, transaction }
      );
    }
    if (user.role === 'STUDENT') {
      await RoommatePost.update(
        { status: 'CLOSED' },
        { where: { author_id: user.id }, transaction }
      );
    }

    await transaction.commit();
    return res.json({
      success: true,
      message: 'Tài khoản của bạn đã được xóa thành công',
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    next(error);
  }
};

/**
 * Lấy thông tin cá nhân của phiên đăng nhập hiện tại
 * GET /api/auth/me
 */
const getMe = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.userId, {
      include: [
        {
          model: StudentUser,
          as: 'studentProfile',
          attributes: ['id', 'student_code', 'university_id', 'academic_year', 'is_edu_verified'],
          required: false,
        },
        {
          model: LandlordUser,
          as: 'landlordProfile',
          attributes: ['id', 'phone_number', 'contact_address'],
          required: false,
        },
      ],
    });

    if (!user) {
      return res.status(404).json({ success: false, message: 'Người dùng không tồn tại' })
    }

    res.json({
      success: true,
      data: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        phone_number: user.phone_number,
        avatar_url: user.avatar_url,
        role: user.role,
        studentProfile: user.studentProfile,
        landlordProfile: user.landlordProfile
      },
    });
  } catch (error) {
    next(error);
  }
};

// Validation rules
const emailRule = body('email').trim().isEmail().withMessage('Email không đúng định dạng').normalizeEmail();

const emailValidation = [emailRule];

const registerValidation = [
  emailRule,
  body('password').isLength({ min: 6 }).withMessage('Mật khẩu tối thiểu 6 ký tự'),
  body('full_name').trim().notEmpty().withMessage('Vui lòng nhập họ và tên'),
  body('phone_number')
    .optional({ nullable: true })
    .matches(/^(0|\+84)[0-9]{9,10}$/)
    .withMessage('Số điện thoại không hợp lệ'),
  body('role')
    .optional()
    .isIn(['STUDENT', 'LANDLORD'])
    .withMessage('Role phải là STUDENT hoặc LANDLORD'),
  body('address')
    .optional({ nullable: true })
    .trim(),
];

const loginValidation = [
  emailRule,
  body('password').notEmpty().withMessage('Vui lòng nhập mật khẩu'),
];

const verifyOtpValidation = [
  emailRule,
  body('otp').trim().isLength({ min: 6, max: 6 }).isNumeric().withMessage('Mã OTP phải gồm 6 chữ số'),
];

const resetPasswordValidation = [
  body('reset_token').trim().notEmpty().withMessage('Thiếu reset_token'),
  body('new_password').isLength({ min: 6 }).withMessage('Mật khẩu mới tối thiểu phải có 6 ký tự'),
];

const changePasswordValidation = [
  body('current_password').notEmpty().withMessage('Thiếu mật khẩu hiện tại'),
  body('new_password').isLength({ min: 6 }).withMessage('Mật khẩu mới tối thiểu phải có 6 ký tự'),
];

const forgotPassword = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: errors.array()[0].msg,
      });
    }
    const { email } = req.body;
    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Email này chưa được đăng ký tài khoản' });
    }
    await issueAndSendOtp(email);
    res.json({
      success: true,
      message: 'Mã xác thực OTP đã được gửi đến email của bạn',
    });
  } catch (error) {
    next(error);
  }
};

const resendOtp = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: errors.array()[0].msg,
      });
    }
    const { email, purpose } = req.body;
    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Email này chưa được đăng ký tài khoản' });
    }
    if (user.status === 'SUSPENDED' || user.status === 'DELETED') {
      return res.status(403).json({ success: false, message: 'Tài khoản đã bị khóa' });
    }
    const resolvedPurpose = purpose === 'REGISTER' || user.status === 'INACTIVE' ? 'REGISTER' : 'RESET_PASSWORD';
    await issueAndSendOtp(email, null, resolvedPurpose);
    res.json({
      success: true,
      message: 'Mã xác thực OTP mới đã được gửi đến email của bạn',
    });
  } catch (error) {
    next(error);
  }
};

const verifyOtp = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: errors.array()[0].msg,
      });
    }
    const { email } = req.body;
    const otp = req.body.otp?.trim();
    if (!otp) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ email và mã OTP' });
    }
    const record = await PasswordResetOtp.findOne({
      where: {
        email,
        is_used: false,
        reset_token: null,
      },
      order: [['created_at', 'DESC']],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!record || new Date() > new Date(record.expires_at)) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Mã OTP không chính xác hoặc đã hết hạn',
      });
    }
    if (record.otp_code !== otp) {
      const nextAttempts = (Number(record.failed_attempts) || 0) + 1;
      const exhausted = nextAttempts >= OTP_MAX_ATTEMPTS;
      await record.update(
        {
          failed_attempts: nextAttempts,
          ...(exhausted && { is_used: true }),
        },
        { transaction }
      );
      await transaction.commit();
      if (exhausted) {
        return res.status(429).json({
          success: false,
          message: 'Bạn đã nhập sai OTP quá 5 lần. Vui lòng yêu cầu mã OTP mới.',
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Mã OTP không chính xác hoặc đã hết hạn',
      });
    }
    // Tách luồng Đăng ký (user INACTIVE) vs Quên mật khẩu (user ACTIVE)
    const user = await User.findOne({ where: { email }, transaction });
    if (user && (user.status === 'SUSPENDED' || user.status === 'DELETED')) {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        message: 'Tài khoản của bạn hiện đang bị khóa hoặc ngưng hoạt động',
      });
    }

    let resetToken = null;
    let tokens = null;

    if (user && user.status === 'INACTIVE') {
      // Luồng kích hoạt sau đăng ký: không sinh reset_token, đánh dấu OTP đã dùng
      if (user.role === 'STUDENT') {
        user.status = 'ACTIVE';
        await user.save({ transaction });
      }
      await record.update({ is_used: true }, { transaction });
      tokens = await issueTokens(user, req.headers['user-agent'] || 'Mobile App', transaction);
    } else {
      // Luồng Quên mật khẩu: chỉ cấp reset_token, không cấp access/refresh token trước khi đặt lại mật khẩu
      resetToken = crypto.randomBytes(32).toString('hex');
      await record.update({ reset_token: resetToken }, { transaction });
    }

    await transaction.commit();

    res.json({
      success: true,
      message: 'Xác thực OTP thành công',
      data: {
        reset_token: resetToken,
        user: user ? {
          id: user.id,
          email: user.email,
          full_name: user.full_name,
          role: user.role,
        } : null,
        tokens,
      },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    next(error);
  }
};

const resetPassword = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const { reset_token, new_password } = req.body;
    if (!reset_token || !new_password) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Thiếu reset_token hoặc mật khẩu mới' });
    }
    if (new_password.length < 6) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Mật khẩu mới tối thiểu phải có 6 ký tự' });
    }
    const record = await PasswordResetOtp.findOne({
      where: {
        reset_token,
        is_used: false,
      },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!record || new Date() > new Date(record.expires_at)) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Phiên đặt lại mật khẩu không hợp lệ hoặc đã hết hạn',
      });
    }
    const user = await User.findOne({ where: { email: record.email }, transaction });
    if (!user) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng' });
    }
    // Cập nhật mật khẩu mới (hook beforeSave trong User.js sẽ tự động băm)
    user.password_hash = new_password;
    user.token_version = (user.token_version || 0) + 1;
    await user.save({ transaction });
    // Đánh dấu mã OTP đã sử dụng xong
    await record.update({ is_used: true }, { transaction });
    // Thu hồi toàn bộ Refresh Token cũ để ép đăng nhập lại trên mọi thiết bị
    await RefreshToken.update({ is_revoked: true }, { where: { user_id: user.id }, transaction });
    await transaction.commit();
    res.json({
      success: true,
      message: 'Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.',
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    next(error);
  }
};

const changePassword = async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) {
      return res.status(400).json({ success: false, message: 'Thiếu mật khẩu hiện tại hoặc mật khẩu mới' });
    }
    if (new_password.length < 6) {
      return res.status(400).json({ success: false, message: 'Mật khẩu mới tối thiểu phải có 6 ký tự' });
    }
    if (current_password === new_password) {
      return res.status(400).json({ success: false, message: 'Mật khẩu mới không được trùng với mật khẩu hiện tại' });
    }

    const user = await User.findByPk(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng' });
    }

    const isMatch = await user.comparePassword(current_password);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Mật khẩu hiện tại không chính xác' });
    }

    user.password_hash = new_password;
    user.token_version = (user.token_version || 0) + 1;
    await user.save();

    await RefreshToken.update({ is_revoked: true }, { where: { user_id: user.id } });

    res.json({
      success: true,
      message: 'Đổi mật khẩu thành công',
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  register,
  login,
  refreshToken,
  logout,
  getMe,
  deleteAccount,
  registerValidation,
  loginValidation,
  emailValidation,
  verifyOtpValidation,
  resetPasswordValidation,
  changePasswordValidation,
  forgotPassword,
  resendOtp,
  verifyOtp,
  resetPassword,
  changePassword,
};
