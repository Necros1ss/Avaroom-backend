const nodemailer = require('nodemailer');
const env = require('../config/env');

const transporter = nodemailer.createTransport({
  host: env.EMAIL_HOST,
  port: env.EMAIL_PORT,
  secure: env.EMAIL_PORT === 465, // true nếu dùng port 465, false cho port 587
  auth: {
    user: env.EMAIL_USER,
    pass: env.EMAIL_PASS,
  },
});

const sendOtpMail = async (toEmail, otpCode, purpose = 'RESET_PASSWORD') => {
  const isRegister = purpose === 'REGISTER';
  const subject = isRegister
    ? `[Avaroom] Mã xác thực đăng ký tài khoản: ${otpCode}`
    : `[Avaroom] Mã xác nhận khôi phục mật khẩu: ${otpCode}`;
  const heading = isRegister ? 'Xác thực đăng ký Avaroom' : 'Khôi phục mật khẩu Avaroom';
  const description = isRegister
    ? 'Cảm ơn bạn đã đăng ký tài khoản Avaroom. Dưới đây là mã xác thực OTP để kích hoạt tài khoản của bạn:'
    : 'Bạn đã yêu cầu đặt lại mật khẩu cho tài khoản liên kết với email này. Dưới đây là mã xác thực OTP của bạn:';

  const mailOptions = {
    from: env.EMAIL_FROM,
    to: toEmail,
    subject,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
        <h2 style="color: #1A1A1A; text-align: center;">${heading}</h2>
        <p>Xin chào,</p>
        <p>${description}</p>
        <div style="text-align: center; margin: 30px 0;">
          <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #2E7D32; background: #E8F5E9; padding: 10px 20px; border-radius: 6px;">${otpCode}</span>
        </div>
        <p>Mã này có hiệu lực trong vòng <strong>10 phút</strong>. Vì lý do bảo mật, vui lòng không chia sẻ mã này cho bất kỳ ai.</p>
        <p>Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email.</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
        <p style="font-size: 12px; color: #888; text-align: center;">Đội ngũ phát triển Avaroom</p>
      </div>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    if (env.NODE_ENV !== 'production') {
      console.log(`📧 [MailService] OTP email sent to ${toEmail} (messageId: ${info.messageId})`);
    }
    return info;
  } catch (error) {
    console.error('❌ [sendOtpMail Error]:', error.message);
    throw error;
  }
};

module.exports = { sendOtpMail };