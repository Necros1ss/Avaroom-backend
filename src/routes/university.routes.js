const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const { University } = require('../models');

/**
 * GET /api/universities?keyword=...
 * Danh sách trường đại học (Public) phục vụ chọn trường trên app
 */
router.get('/', async (req, res, next) => {
  try {
    const keyword = req.query.keyword ? String(req.query.keyword).trim() : '';
    const where = keyword
      ? {
          [Op.or]: [
            { name: { [Op.iLike]: `%${keyword}%` } },
            { short_name: { [Op.iLike]: `%${keyword}%` } },
            { campus_name: { [Op.iLike]: `%${keyword}%` } },
          ],
        }
      : {};

    const universities = await University.findAll({
      where,
      order: [['name', 'ASC']],
      limit: 50,
    });

    return res.json({
      success: true,
      data: universities,
    });
  } catch (error) {
    console.error('❌ [getUniversities Error]:', error);
    next(error);
  }
});

module.exports = router;
