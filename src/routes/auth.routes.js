const express = require('express');
const router = express.Router();
const {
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
} = require('../controllers/auth.controller');
const { auth } = require('../middleware/auth.middleware');
const { loginLimiter, registerLimiter, refreshTokenLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate');

// Public endpoints
router.post('/register', registerLimiter, registerValidation, register);
router.post('/login', loginLimiter, loginValidation, login);
router.post('/refresh-token', refreshTokenLimiter, refreshToken);

// Protected endpoints (yêu cầu JWT)
router.get('/me', auth, getMe);
router.delete('/me', auth, deleteAccount);
router.post('/logout', auth, logout);
router.put('/change-password', auth, changePasswordValidation, validate, changePassword);
router.patch('/change-password', auth, changePasswordValidation, validate, changePassword);

router.post('/forgot-password', loginLimiter, emailValidation, forgotPassword);
router.post('/resend-otp', loginLimiter, emailValidation, validate, resendOtp);
router.post('/verify-otp', loginLimiter, verifyOtpValidation, validate, verifyOtp);
router.post('/reset-password', loginLimiter, resetPasswordValidation, validate, resetPassword);

module.exports = router;
