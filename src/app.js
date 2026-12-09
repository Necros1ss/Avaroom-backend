const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const env = require('./config/env');
const { connectDB, sequelize } = require('./config/database');
const { errorHandler, notFound } = require('./middleware/errorHandler');
const initSocket = require('./socket');

// Routes
const authRoutes = require('./routes/auth.routes');
const chatRoutes = require('./routes/chat.routes');
const landlordRoutes = require('./routes/landlord.routes');
const roomRoutes = require('./routes/room.routes');
const studentRoutes = require('./routes/student.routes');
const recommendationRoutes = require('./routes/recommendation.routes');
const universityRoutes = require('./routes/university.routes');
const notificationRoutes = require('./routes/notification.routes');
const reportRoutes = require('./routes/report.routes');

const app = express();
app.set('trust proxy', 1);

// HTTP Server dùng chung duy nhất cho Express và Socket.IO
const server = http.createServer(app);
const io = initSocket(server);
app.set('io', io);

const corsOrigins = env.CORS_ORIGIN === '*'
  ? '*'
  : env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
if (env.NODE_ENV === 'production' && corsOrigins === '*') {
  console.warn('⚠️ [Security] CORS_ORIGIN="*" trong môi trường production. Nên cấu hình domain cụ thể.');
}

// Middleware
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));
app.use(cors({
  origin: corsOrigins,
  credentials: corsOrigins !== '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

if (env.NODE_ENV !== 'test') {
  app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
}

// Health Check
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'Avaroom Auth API (PostgreSQL) đang hoạt động bình thường!',
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});

// Mount Routes
app.use('/api/auth', authRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/landlord', landlordRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/recommendations', recommendationRoutes);
app.use('/api/universities', universityRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/reports', reportRoutes);

// Error handlers
app.use(notFound);
app.use(errorHandler);

// Start Server
const startServer = async () => {
  try {
    await connectDB();

    const PORT = env.PORT || 3000;
    server.listen(PORT, () => {
      console.log('');
      console.log('🛡️  ═══════════════════════════════════════════════');
      console.log(`🚀 Avaroom Auth Service (PostgreSQL) đang chạy!`);
      console.log(`📍 URL: http://localhost:${PORT}`);
      console.log(`🔑 Auth Endpoint: http://localhost:${PORT}/api/auth`);
      console.log(`💬 Chat Realtime (Socket.IO): Ready on port ${PORT}`);
      console.log(`❤️  Health: http://localhost:${PORT}/api/health`);
      console.log('🛡️  ═══════════════════════════════════════════════');
      console.log('');
    });
  } catch (error) {
    console.error('❌ Lỗi khởi động server:', error.message);
    process.exit(1);
  }
};

startServer();

const gracefulShutdown = (signal) => {
  console.log(`\n🛑 Nhận tín hiệu ${signal}, đang đóng server...`);
  const forceTimer = setTimeout(() => process.exit(1), 10000);
  forceTimer.unref();

  io.close(() => {
    server.close(async () => {
      try {
        await sequelize.close();
      } catch (_) {}
      process.exit(0);
    });
  });
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

app.server = server;
app.io = io;

module.exports = app;
