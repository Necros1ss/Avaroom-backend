const dotenv = require('dotenv');
const path = require('path');

const envFile = process.env.ENV_FILE || (process.env.NODE_ENV === 'test' ? '.env.test.local' : '.env');
dotenv.config({ path: path.resolve(process.cwd(), envFile) });

if (process.env.NODE_ENV === 'production') {
  const secret = process.env.JWT_SECRET || '';
  if (!secret || secret.length < 32 || secret === 'avaroom-jwt-secret-key-32-chars-min') {
    throw new Error('FATAL: JWT_SECRET in production must be set, >= 32 chars, and not the default dev secret');
  }
}

const ocrApiKeys = Array.from(
  new Set(
    [process.env.OCR_SPACE_API_KEYS, process.env.OCR_SPACE_API_KEY]
      .filter(Boolean)
      .flatMap((v) => String(v).split(','))
      .map((s) => s.trim())
      .filter(Boolean)
  )
);

module.exports = {
  PORT: parseInt(process.env.PORT, 10) || 3000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',
  PUBLIC_BASE_URL: (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, ''),

  // Database PostgreSQL
  DB_HOST: process.env.DB_HOST || '127.0.0.1',
  DB_PORT: parseInt(process.env.DB_PORT, 10) || 5432,
  DB_NAME: process.env.DB_NAME || 'avaroom',
  DB_USER: process.env.DB_USER || 'postgres',
  DB_PASSWORD: process.env.DB_PASSWORD || 'postgres',
  DATABASE_URL: process.env.DATABASE_URL || null,

  // JWT & Auth
  JWT_SECRET: process.env.JWT_SECRET || 'avaroom-jwt-secret-key-32-chars-min',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '15m',
  REFRESH_TOKEN_EXPIRES_IN: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',

  EMAIL_HOST: process.env.EMAIL_HOST || 'smtp.gmail.com',
  EMAIL_PORT: parseInt(process.env.EMAIL_PORT, 10) || 587,
  EMAIL_USER: process.env.EMAIL_USER || '',
  EMAIL_PASS: process.env.EMAIL_PASS || '',
  EMAIL_FROM: process.env.EMAIL_FROM || 'Avaroom Support <no-reply@avaroom.vn>',

  OCR_SPACE_API_KEY: ocrApiKeys[0] || '',
  OCR_SPACE_API_KEYS: ocrApiKeys,
  OCR_MAX_FILE_SIZE_KB: parseInt(process.env.OCR_MAX_FILE_SIZE_KB, 10) || 1024,

  // AI Recommendation (Gemini API)
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  AI_TIMEOUT_MS: parseInt(process.env.AI_TIMEOUT_MS, 10) || 6000,
  AI_CACHE_TTL_SEC: parseInt(process.env.AI_CACHE_TTL_SEC, 10) || 900,
};
