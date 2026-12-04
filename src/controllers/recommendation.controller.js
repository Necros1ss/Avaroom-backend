const { getRecommendedRooms } = require('../services/recommendation.service');

/**
 * GET /api/recommendations/rooms
 * Đề xuất phòng trọ cá nhân hóa cho sinh viên (Home Toggle)
 */
const getRecommendations = async (req, res, next) => {
  try {
    const mode = req.query.mode || 'all';
    const limit = parseInt(req.query.limit, 10) || 10;
    const refresh = req.query.refresh === 'true' || req.query.refresh === '1';

    const result = await getRecommendedRooms({
      userId: req.user.id,
      mode,
      limit,
      refresh,
    });

    return res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('❌ [getRecommendations Error]:', error);
    next(error);
  }
};

module.exports = {
  getRecommendations,
};
