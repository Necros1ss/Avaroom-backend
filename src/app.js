const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const env = require('./config/env');
const { connectDB } = require('./config/database');
const { errorHandler, notFound } = require('./middleware/errorHandler');

// Routes
const authRoutes = require('./routes/auth.routes');
const landlordRoutes = require('./routes/landlord.routes');
const roomRoutes = require('./routes/room.routes');
const studentRoutes = require('./routes/student.routes');
const chatRoutes = require('./routes/chat.routes');

const app = express();
app.set('trust proxy', 1);

// Tin tưởng proxy (Nginx Reverse Proxy chuyển tiếp request từ port 80 -> 3000)
// Giúp express-rate-limit nhận diện đúng IP client qua X-Forwarded-For

// Middleware
app.use(helmet());
app.use(cors({
  origin: '*',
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
app.use('/api/landlord', landlordRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/chat', chatRoutes);

// Error handlers
app.use(notFound);
app.use(errorHandler);

// Start Server
const startServer = async () => {
  try {
    await connectDB();

    const PORT = env.PORT || 3000;
    app.listen(PORT, () => {
      console.log('');
      console.log('🛡️  ═══════════════════════════════════════════════');
      console.log(`🚀 Avaroom Auth Service (PostgreSQL) đang chạy!`);
      console.log(`📍 URL: http://localhost:${PORT}`);
      console.log(`🔑 Auth Endpoint: http://localhost:${PORT}/api/auth`);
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

module.exports = app;
