const express = require('express');
const router = express.Router();
const { query } = require('express-validator');
const { auth, authorize } = require('../middleware/auth.middleware');
const { aiRecommendationLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate');
const { getRecommendations } = require('../controllers/recommendation.controller');

const recommendationValidation = [
  query('mode').optional().isIn(['all', 'near_university', 'roommate']).withMessage('mode phải là all, near_university hoặc roommate'),
  query('limit').optional().isInt({ min: 1, max: 25 }).withMessage('limit phải từ 1 đến 25'),
  query('refresh').optional().isIn(['true', 'false', '1', '0']).withMessage('refresh không hợp lệ'),
];

router.get(
  '/rooms',
  auth,
  authorize('STUDENT'),
  aiRecommendationLimiter,
  recommendationValidation,
  validate,
  getRecommendations
);

module.exports = router;
