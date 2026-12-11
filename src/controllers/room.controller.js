const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Room, RoomImage, Amenity, User, LandlordUser, RoomView, Review } = require('../models');
const { Op, Sequelize } = require('sequelize');
const { sequelize } = require('../config/database');
const env = require('../config/env');

const UPLOAD_ROOMS_DIR = path.join(__dirname, '..', '..', 'uploads', 'rooms');

const resolveImageUrl = (url) => {
  if (!url || typeof url !== 'string') return url || null;
  const trimmed = url.trim();
  if (trimmed.startsWith('/uploads/') && env.PUBLIC_BASE_URL) {
    return `${env.PUBLIC_BASE_URL}${trimmed}`;
  }
  return trimmed;
};

const deleteLocalUploadFiles = async (urls) => {
  if (!Array.isArray(urls) || urls.length === 0) return;
  await Promise.all(
    urls.map(async (rawUrl) => {
      if (!rawUrl || typeof rawUrl !== 'string') return;
      const idx = rawUrl.indexOf('/uploads/rooms/');
      if (idx === -1) return;
      const tail = rawUrl.slice(idx + '/uploads/rooms/'.length).split('?')[0];
      const filename = path.basename(tail);
      if (!filename || filename === '.' || filename === '..') return;
      await fs.promises.unlink(path.join(UPLOAD_ROOMS_DIR, filename)).catch(() => {});
    })
  );
};

const AMENITY_RULES = [
  { key: 'has_wifi', label: 'WiFi', keywords: ['wifi', 'mạng'] },
  { key: 'has_ac', label: 'Điều hòa', keywords: ['điều hòa', 'máy lạnh', 'ac'] },
  { key: 'has_parking', label: 'Giữ xe', keywords: ['giữ xe', 'đỗ xe', 'parking'] },
  { key: 'has_private_bathroom', label: 'WC riêng', keywords: ['vệ sinh', 'wc', 'bathroom'] },
  { key: 'has_kitchen', label: 'Bếp', keywords: ['bếp', 'kitchen', 'nấu ăn'] },
  { key: 'has_security', label: 'An ninh', keywords: ['an ninh', 'bảo vệ', 'camera'] },
];

const detectImageExt = (buf) => {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  return null;
};

const resolveBooleanAmenityIds = async (body, transaction) => {
  const ids = [];
  for (const rule of AMENITY_RULES) {
    const val = body[rule.key];
    if (val === true || val === 'true' || val === 1 || val === '1') {
      const [amenity] = await Amenity.findOrCreate({
        where: { name: rule.label },
        defaults: { name: rule.label },
        transaction,
      });
      ids.push(amenity.id);
    }
  }
  return ids;
};

const parseFiniteNumber = (val) => {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
};

const buildAmenityExistsClause = (keywords) => {
  const likeConds = keywords
    .map((kw) => `a.name ILIKE ${sequelize.escape(`%${kw}%`)}`)
    .join(' OR ');
  return Sequelize.literal(
    `EXISTS (SELECT 1 FROM room_amenities ra JOIN amenities a ON a.id = ra.amenity_id WHERE ra.room_id = "Room"."id" AND (${likeConds}))`
  );
};

/**
 * Xây dựng bộ lọc dùng chung cho danh sách phòng và Map View
 */
const buildRoomSearchQuery = async (query) => {
  const {
    district,
    min_price,
    max_price,
    room_type,
    keyword,
    lat,
    lng,
    radius_km,
    radius,
    university_id,
    sw_lat,
    sw_lng,
    ne_lat,
    ne_lng,
    amenity_ids,
    amenities,
  } = query;

  const where = {
    room_status: 'AVAILABLE',
    approval_status: env.NODE_ENV === 'production'
      ? 'APPROVED'
      : { [Op.in]: ['APPROVED', 'PENDING'] },
  };
  const andConditions = [];

  if (district) {
    where.district = { [Op.iLike]: `%${district}%` };
  }

  if (keyword) {
    where[Op.or] = [
      { title: { [Op.iLike]: `%${keyword}%` } },
      { street_address: { [Op.iLike]: `%${keyword}%` } },
      { district: { [Op.iLike]: `%${keyword}%` } },
      { description: { [Op.iLike]: `%${keyword}%` } },
    ];
  }

  if (room_type) {
    where.room_type = room_type;
  }

  if (min_price || max_price) {
    where.price = {};
    if (min_price) where.price[Op.gte] = Number(min_price);
    if (max_price) where.price[Op.lte] = Number(max_price);
  }

  // Lọc theo bounding box của bản đồ (Map View)
  const swLat = parseFiniteNumber(sw_lat);
  const swLng = parseFiniteNumber(sw_lng);
  const neLat = parseFiniteNumber(ne_lat);
  const neLng = parseFiniteNumber(ne_lng);
  if (
    swLat !== null && swLng !== null && neLat !== null && neLng !== null &&
    swLat <= neLat && swLng <= neLng
  ) {
    andConditions.push(
      { latitude: { [Op.between]: [swLat, neLat] } },
      { longitude: { [Op.between]: [swLng, neLng] } }
    );
  }

  // Xác định tâm tìm kiếm theo bán kính (tọa độ trực tiếp hoặc trường đại học)
  let centerLat = parseFiniteNumber(lat);
  let centerLng = parseFiniteNumber(lng);

  if (university_id !== undefined && university_id !== '') {
    const uniId = Number.parseInt(university_id, 10);
    if (!Number.isInteger(uniId) || uniId <= 0) {
      return { emptyResult: true };
    }
    const [uniRows] = await sequelize.query(
      'SELECT latitude, longitude FROM universities WHERE id = :id LIMIT 1',
      { replacements: { id: uniId } }
    );
    if (!uniRows || uniRows.length === 0) {
      return { emptyResult: true };
    }
    centerLat = Number(uniRows[0].latitude);
    centerLng = Number(uniRows[0].longitude);
  }

  let haversineSql = null;
  if (
    centerLat !== null && centerLng !== null &&
    centerLat >= -90 && centerLat <= 90 &&
    centerLng >= -180 && centerLng <= 180
  ) {
    const parsedRadius = parseFiniteNumber(radius_km ?? radius);
    const radiusKm = parsedRadius !== null && parsedRadius > 0 ? parsedRadius : 5;

    // Bounding box sơ bộ để tận dụng index (latitude, longitude) trước khi tính Haversine
    const latDelta = radiusKm / 111.32;
    const cosLat = Math.max(0.01, Math.cos((centerLat * Math.PI) / 180));
    const lngDelta = radiusKm / (111.32 * cosLat);

    andConditions.push(
      { latitude: { [Op.between]: [centerLat - latDelta, centerLat + latDelta] } },
      { longitude: { [Op.between]: [centerLng - lngDelta, centerLng + lngDelta] } }
    );

    haversineSql = `(6371 * acos(LEAST(1.0, GREATEST(-1.0, cos(radians(${centerLat})) * cos(radians("Room"."latitude")) * cos(radians("Room"."longitude") - radians(${centerLng})) + sin(radians(${centerLat})) * sin(radians("Room"."latitude"))))))`;
    andConditions.push(Sequelize.where(Sequelize.literal(haversineSql), Op.lte, radiusKm));
  }

  // Lọc theo tiện nghi dạng boolean flag (has_wifi=true, has_ac=true, ...)
  for (const rule of AMENITY_RULES) {
    const flag = query[rule.key];
    if (flag === 'true' || flag === '1' || flag === true) {
      andConditions.push(buildAmenityExistsClause(rule.keywords));
    }
  }

  // Lọc theo danh sách amenity_ids (ví dụ: amenity_ids=1,2,3)
  if (amenity_ids) {
    const ids = String(amenity_ids)
      .split(',')
      .map((v) => Number.parseInt(v.trim(), 10))
      .filter((id) => Number.isInteger(id) && id > 0);
    for (const id of ids) {
      andConditions.push(
        Sequelize.literal(
          `EXISTS (SELECT 1 FROM room_amenities ra WHERE ra.room_id = "Room"."id" AND ra.amenity_id = ${id})`
        )
      );
    }
  }

  // Lọc theo danh sách tên tiện nghi (ví dụ: amenities=wifi,máy lạnh)
  if (amenities) {
    const names = String(amenities)
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    for (const name of names) {
      andConditions.push(buildAmenityExistsClause([name]));
    }
  }

  if (andConditions.length > 0) {
    where[Op.and] = andConditions;
  }

  return { emptyResult: false, where, haversineSql };
};

const attachReviewStats = async (rooms) => {
  if (!Array.isArray(rooms) || rooms.length === 0) return;
  const ids = rooms.map((r) => Number(r.id)).filter((id) => id > 0);
  if (ids.length === 0) return;
  const stats = await Review.findAll({
    where: { room_id: { [Op.in]: ids } },
    attributes: [
      'room_id',
      [Sequelize.fn('COUNT', Sequelize.col('id')), 'review_count'],
      [Sequelize.fn('AVG', Sequelize.col('rating')), 'average_rating'],
    ],
    group: ['room_id'],
    raw: true,
  });
  const map = new Map();
  stats.forEach((s) => {
    map.set(Number(s.room_id), {
      review_count: Number(s.review_count) || 0,
      average_rating: s.average_rating != null ? Math.round(Number(s.average_rating) * 10) / 10 : null,
    });
  });
  rooms.forEach((r) => {
    const st = map.get(Number(r.id));
    if (st) {
      r.setDataValue ? r.setDataValue('review_count', st.review_count) : (r.review_count = st.review_count);
      r.setDataValue ? r.setDataValue('average_rating', st.average_rating) : (r.average_rating = st.average_rating);
      if (r.dataValues) {
        r.dataValues.review_count = st.review_count;
        r.dataValues.average_rating = st.average_rating;
      }
    }
  });
};

/**
 * Format một record Room thành JSON khớp với model RoomResponse của Android app
 */
const formatRoomForApp = (room) => {
  const plain = room.get ? room.get({ plain: true }) : room;

  // Lấy danh sách ảnh
  const images = Array.isArray(plain.images) ? plain.images : [];
  const coverImg = images.find(img => img.is_cover) || images[0];
  const thumbnailUrl = coverImg ? resolveImageUrl(coverImg.image_url) : null;
  const imageUrls = images.map(img => resolveImageUrl(img.image_url));

  // Ghép địa chỉ đầy đủ: số nhà + đường, phường/xã, quận/huyện, tỉnh/TP (loại bỏ trùng lặp kể cả khi gộp trong 1 chuỗi)
  const seenParts = new Set();
  const addressParts = [plain.street_address, plain.ward, plain.district, plain.province]
    .flatMap((p) => (p != null ? String(p).split(',') : []))
    .map((p) => p.trim())
    .filter((p) => {
      if (!p) return false;
      const key = p.toLowerCase();
      if (seenParts.has(key)) return false;
      seenParts.add(key);
      return true;
    });
  const fullAddress = addressParts.join(', ');

  // Tiện nghi (nếu có nạp qua amenities)
  const amenityList = Array.isArray(plain.amenities) ? plain.amenities.map(a => (a.name || '').toLowerCase()) : [];
  const amenityFlags = {};
  for (const rule of AMENITY_RULES) {
    amenityFlags[rule.key] = amenityList.some(a => rule.keywords.some(kw => a.includes(kw)));
  }

  const formatted = {
    id: plain.id,
    landlord_id: plain.landlord_id,
    title: plain.title,
    description: plain.description,
    address: fullAddress,
    district: plain.district,
    city: plain.province,
    price: Math.round(Number(plain.price) || 0),
    deposit: plain.deposit != null ? Math.round(Number(plain.deposit) || 0) : null,
    electricity_cost: plain.electricity_cost != null ? Math.round(Number(plain.electricity_cost)) : null,
    water_cost: plain.water_cost != null ? Math.round(Number(plain.water_cost)) : null,
    internet_cost: plain.internet_cost != null ? Math.round(Number(plain.internet_cost)) : null,
    parking_fee: plain.parking_fee != null ? Math.round(Number(plain.parking_fee)) : null,
    area: Number(plain.area_sqm) || 0,
    room_type: plain.room_type,
    gender_requirement: plain.gender_requirement || 'ANY',
    lifestyle_tags: Array.isArray(plain.lifestyle_tags) ? plain.lifestyle_tags : [],
    available_slots: Array.isArray(plain.available_slots) ? plain.available_slots : [],
    amenities: Array.isArray(plain.amenities)
      ? plain.amenities.map((a) => a && a.name).filter(Boolean)
      : [],
    max_occupants: plain.max_occupants || 2,
    ...amenityFlags,
    thumbnail_url: thumbnailUrl,
    image_urls: imageUrls,
    latitude: Number(plain.latitude) || 0,
    longitude: Number(plain.longitude) || 0,
    status: plain.room_status,
    average_rating: plain.average_rating != null ? Number(plain.average_rating) : null,
    review_count: Number(plain.review_count) || 0,
    landlord: plain.landlord ? {
      id: plain.landlord.id,
      full_name: plain.landlord.full_name,
      avatar_url: plain.landlord.avatar_url,
      phone_number: plain.landlord.phone_number,
    } : null,
    created_at: plain.created_at,
  };

  if (plain.distance_km !== undefined && plain.distance_km !== null) {
    formatted.distance_km = Math.round(Number(plain.distance_km) * 100) / 100;
  }

  return formatted;
};

/**
 * GET /api/rooms
 * Danh sách phòng trọ & tìm kiếm nâng cao cho sinh viên
 */
const getRooms = async (req, res, next) => {
  try {
    const { page = 1, limit = 10 } = req.query;

    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const offset = (pageNum - 1) * limitNum;

    const { emptyResult, where, haversineSql } = await buildRoomSearchQuery(req.query);
    if (emptyResult) {
      return res.json({
        success: true,
        data: {
          rooms: [],
          pagination: { total: 0, page: pageNum, limit: limitNum, total_pages: 1 },
        },
      });
    }

    const queryOptions = {
      where,
      include: [
        {
          model: User,
          as: 'landlord',
          attributes: ['id', 'full_name', 'avatar_url', 'phone_number'],
        },
        {
          model: RoomImage,
          as: 'images',
          attributes: ['id', 'image_url', 'is_cover', 'display_order'],
          required: false,
        },
        {
          model: Amenity,
          as: 'amenities',
          attributes: ['id', 'name'],
          through: { attributes: [] },
          required: false,
        },
      ],
      order: haversineSql
        ? [
            [Sequelize.literal(haversineSql), 'ASC'],
            ['is_featured', 'DESC'],
            ['created_at', 'DESC'],
          ]
        : [
            ['is_featured', 'DESC'],
            ['created_at', 'DESC'],
          ],
      limit: limitNum,
      offset,
      distinct: true, // Tránh duplicate count khi join Many-to-Many
    };

    if (haversineSql) {
      queryOptions.attributes = {
        include: [[Sequelize.literal(haversineSql), 'distance_km']],
      };
    }

    const { count, rows } = await Room.findAndCountAll(queryOptions);

    await attachReviewStats(rows);
    const formattedRooms = rows.map(formatRoomForApp);

    return res.json({
      success: true,
      data: {
        rooms: formattedRooms,
        pagination: {
          total: count,
          page: pageNum,
          limit: limitNum,
          total_pages: Math.ceil(count / limitNum) || 1,
        },
      },
    });
  } catch (error) {
    console.error('❌ [getRooms Error]:', error);
    next(error);
  }
};

/**
 * GET /api/rooms/map
 * Dữ liệu ghim phòng gọn nhẹ cho Map View (theo bán kính hoặc bounding box)
 */
const getRoomsOnMap = async (req, res, next) => {
  try {
    const limitNum = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const { emptyResult, where, haversineSql } = await buildRoomSearchQuery(req.query);

    if (emptyResult) {
      return res.json({
        success: true,
        data: { rooms: [], total: 0 },
      });
    }

    const attributes = ['id', 'title', 'price', 'room_type', 'latitude', 'longitude', 'district', 'province', 'is_featured', 'created_at'];
    if (haversineSql) {
      attributes.push([Sequelize.literal(haversineSql), 'distance_km']);
    }

    const rows = await Room.findAll({
      where,
      attributes,
      include: [
        {
          model: RoomImage,
          as: 'images',
          attributes: ['image_url', 'is_cover'],
          required: false,
        },
      ],
      order: haversineSql
        ? [[Sequelize.literal(haversineSql), 'ASC'], ['is_featured', 'DESC']]
        : [['is_featured', 'DESC'], ['created_at', 'DESC']],
      limit: limitNum,
    });

    const rooms = rows.map((room) => {
      const plain = room.get ? room.get({ plain: true }) : room;
      const images = Array.isArray(plain.images) ? plain.images : [];
      const cover = images.find((img) => img.is_cover) || images[0];
      const item = {
        id: plain.id,
        title: plain.title,
        price: Math.round(Number(plain.price) || 0),
        room_type: plain.room_type,
        district: plain.district,
        city: plain.province,
        latitude: Number(plain.latitude) || 0,
        longitude: Number(plain.longitude) || 0,
        thumbnail_url: cover ? resolveImageUrl(cover.image_url) : null,
      };
      if (plain.distance_km !== undefined && plain.distance_km !== null) {
        item.distance_km = Math.round(Number(plain.distance_km) * 100) / 100;
      }
      return item;
    });

    return res.json({
      success: true,
      data: {
        rooms,
        total: rooms.length,
      },
    });
  } catch (error) {
    console.error('❌ [getRoomsOnMap Error]:', error);
    next(error);
  }
};

/**
 * GET /api/rooms/:id
 * Chi tiết một phòng trọ
 */
const getRoomById = async (req, res, next) => {
  try {
    const room = await Room.findOne({
      where: {
        id: req.params.id,
        room_status: { [Op.ne]: 'HIDDEN' },
        approval_status: env.NODE_ENV === 'production'
          ? 'APPROVED'
          : { [Op.in]: ['APPROVED', 'PENDING'] },
      },
      include: [
        {
          model: User,
          as: 'landlord',
          attributes: ['id', 'full_name', 'avatar_url', 'phone_number'],
          include: [
            {
              model: LandlordUser,
              as: 'landlordProfile',
              attributes: ['phone_number', 'contact_address'],
            },
          ],
        },
        {
          model: RoomImage,
          as: 'images',
          attributes: ['id', 'image_url', 'is_cover', 'display_order'],
        },
        {
          model: Amenity,
          as: 'amenities',
          attributes: ['id', 'name', 'icon_url'],
          through: { attributes: [] },
        },
      ],
    });

    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng trọ này hoặc phòng đã bị ẩn',
      });
    }

    // Tăng lượt xem & ghi nhận lịch sử xem phòng cho AI (không chặn flow, debounce 30 phút)
    room.increment('view_count').catch(() => {});
    if (req.userId) {
      const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000);
      RoomView.findOne({
        where: {
          room_id: room.id,
          user_id: req.userId,
          viewed_at: { [Op.gte]: thirtyMinsAgo },
        },
        attributes: ['id'],
      })
        .then((recent) => {
          if (!recent) {
            return RoomView.create({
              room_id: room.id,
              user_id: req.userId,
              ip_address: req.ip || null,
            });
          }
          return null;
        })
        .catch(() => {});
    }

    await attachReviewStats([room]);
    return res.json({
      success: true,
      data: formatRoomForApp(room),
    });
  } catch (error) {
    console.error('❌ [getRoomById Error]:', error);
    next(error);
  }
};

/**
 * POST /api/rooms/upload-images (Chủ trọ upload ảnh phòng)
 */
const uploadRoomImages = async (req, res, next) => {
  try {
    const files = req.files || [];
    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất 1 ảnh phòng' });
    }

    await fs.promises.mkdir(UPLOAD_ROOMS_DIR, { recursive: true });
    const urls = [];

    for (const file of files) {
      const ext = detectImageExt(file.buffer);
      if (!ext) {
        return res.status(400).json({
          success: false,
          message: 'Định dạng ảnh không hợp lệ (chỉ hỗ trợ JPG, PNG, WEBP)',
        });
      }
      const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
      await fs.promises.writeFile(path.join(UPLOAD_ROOMS_DIR, filename), file.buffer);
      urls.push(`/uploads/rooms/${filename}`);
    }

    return res.status(201).json({
      success: true,
      message: 'Tải ảnh phòng thành công',
      data: { urls },
    });
  } catch (error) {
    console.error('❌ [uploadRoomImages Error]:', error);
    next(error);
  }
};

/**
 * POST /api/rooms (Chủ trọ đăng bài)
 */
const parseOptionalFee = (val) => {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : null;
};

const normalizeAvailableSlots = (raw) => {
  if (!Array.isArray(raw)) return null;
  const cleaned = Array.from(new Set(
    raw
      .filter((s) => typeof s === 'string' && /^\d{2}:\d{2}(\s*-\s*\d{2}:\d{2})?$/.test(s.trim()))
      .map((s) => s.trim().replace(/\s*-\s*/, '-'))
  )).slice(0, 12);
  return cleaned.length > 0 ? cleaned : null;
};

const normalizeLifestyleTags = (raw) => {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(
    raw.map((t) => String(t || '').trim()).filter(Boolean)
  )).slice(0, 12);
};

const normalizeGenderRequirement = (raw) => {
  const val = String(raw || 'ANY').toUpperCase();
  return ['ANY', 'MALE', 'FEMALE'].includes(val) ? val : 'ANY';
};

const createRoom = async (req, res, next) => {
  try {
    const {
      title, description, price, deposit,
      electricity_cost, water_cost, internet_cost, parking_fee,
      area_sqm, max_occupants,
      province, district, ward, street_address, latitude, longitude,
      room_type, images, image_urls, amenity_ids, available_slots,
      gender_requirement, lifestyle_tags,
    } = req.body;

    if (!title || !price || !district || !street_address) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp tiêu đề, giá phòng, quận/huyện và địa chỉ cụ thể',
      });
    }

    const rawImages = Array.isArray(images) ? images : (Array.isArray(image_urls) ? image_urls : []);
    const validImages = rawImages
      .filter((u) => typeof u === 'string' && /^(https?:\/\/|\/uploads\/)/i.test(u.trim()))
      .slice(0, 10);

    const validSlots = normalizeAvailableSlots(available_slots);

    const transaction = await sequelize.transaction();
    let newRoom;
    try {
      newRoom = await Room.create({
        landlord_id: req.user.id,
        title,
        description: description || '',
        price: Number(price),
        deposit: Number(deposit) || 0,
        electricity_cost: parseOptionalFee(electricity_cost),
        water_cost: parseOptionalFee(water_cost),
        internet_cost: parseOptionalFee(internet_cost),
        parking_fee: parseOptionalFee(parking_fee),
        area_sqm: Number(area_sqm) || 20,
        available_slots: validSlots,
        max_occupants: Number(max_occupants) || 2,
        province: (province || 'TP. Hồ Chí Minh').trim(),
        district: district != null ? String(district).trim() : '',
        ward: (ward || '').trim(),
        street_address: street_address != null ? String(street_address).trim() : '',
        latitude: Number(latitude) || 10.7769,
        longitude: Number(longitude) || 106.7009,
        room_type: room_type || 'PRIVATE_ROOM',
        gender_requirement: normalizeGenderRequirement(gender_requirement),
        lifestyle_tags: normalizeLifestyleTags(lifestyle_tags),
        room_status: 'AVAILABLE',
        // shortcut: auto-approve rooms until an admin moderation flow exists
        approval_status: 'APPROVED',
      }, { transaction });

      if (validImages.length > 0) {
        const imgRecords = validImages.map((url, idx) => ({
          room_id: newRoom.id,
          image_url: url.trim(),
          is_cover: idx === 0,
          display_order: idx,
        }));
        await RoomImage.bulkCreate(imgRecords, { transaction });
      }

      const combinedAmenityIds = new Set(Array.isArray(amenity_ids) ? amenity_ids : []);
      const boolAmenityIds = await resolveBooleanAmenityIds(req.body, transaction);
      boolAmenityIds.forEach((id) => combinedAmenityIds.add(id));
      if (combinedAmenityIds.size > 0) {
        await newRoom.setAmenities(Array.from(combinedAmenityIds), { transaction });
      }

      await transaction.commit();
    } catch (txError) {
      await transaction.rollback();
      throw txError;
    }

    return res.status(201).json({
      success: true,
      message: 'Tạo bài đăng phòng trọ thành công!',
      data: newRoom,
    });
  } catch (error) {
    console.error('❌ [createRoom Error]:', error);
    next(error);
  }
};

/**
 * PUT /api/rooms/:id (Chủ trọ sửa bài)
 */
const updateRoom = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const room = await Room.findOne({
      where: { id: req.params.id, landlord_id: req.user.id },
      transaction,
    });

    if (!room) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng trọ hoặc bạn không có quyền sửa',
      });
    }

    const fields = [
      'title', 'description', 'price', 'deposit',
      'electricity_cost', 'water_cost', 'internet_cost', 'parking_fee',
      'area_sqm', 'max_occupants',
      'province', 'district', 'ward', 'street_address', 'latitude', 'longitude',
      'room_type', 'room_status',
    ];

    const addressFields = new Set(['province', 'district', 'ward', 'street_address']);
    fields.forEach((f) => {
      if (req.body[f] !== undefined) {
        const val = req.body[f];
        room[f] = addressFields.has(f) && typeof val === 'string' ? val.trim() : val;
      }
    });
    if (req.body.available_slots !== undefined) {
      room.available_slots = normalizeAvailableSlots(req.body.available_slots);
    }
    if (req.body.gender_requirement !== undefined) {
      room.gender_requirement = normalizeGenderRequirement(req.body.gender_requirement);
    }
    if (req.body.lifestyle_tags !== undefined) {
      room.lifestyle_tags = normalizeLifestyleTags(req.body.lifestyle_tags);
    }

    await room.save({ transaction });

    let removedImageUrls = [];
    if (req.body.images !== undefined || req.body.image_urls !== undefined) {
      const rawImages = Array.isArray(req.body.images)
        ? req.body.images
        : (Array.isArray(req.body.image_urls) ? req.body.image_urls : []);
      const validImages = rawImages
        .filter((u) => typeof u === 'string' && /^(https?:\/\/|\/uploads\/)/i.test(u.trim()))
        .map((u) => u.trim())
        .slice(0, 10);

      const existingImages = await RoomImage.findAll({
        where: { room_id: room.id },
        attributes: ['image_url'],
        transaction,
      });
      removedImageUrls = existingImages
        .map((img) => img.image_url)
        .filter((url) => !validImages.includes(url));

      await RoomImage.destroy({ where: { room_id: room.id }, transaction });
      if (validImages.length > 0) {
        const imgRecords = validImages.map((url, idx) => ({
          room_id: room.id,
          image_url: url,
          is_cover: idx === 0,
          display_order: idx,
        }));
        await RoomImage.bulkCreate(imgRecords, { transaction });
      }
    }

    const hasAmenityFlags = AMENITY_RULES.some((r) => req.body[r.key] !== undefined);
    if (req.body.amenity_ids !== undefined || hasAmenityFlags) {
      const combinedAmenityIds = new Set(Array.isArray(req.body.amenity_ids) ? req.body.amenity_ids : []);
      const boolAmenityIds = await resolveBooleanAmenityIds(req.body, transaction);
      boolAmenityIds.forEach((id) => combinedAmenityIds.add(id));
      await room.setAmenities(Array.from(combinedAmenityIds), { transaction });
    }

    await transaction.commit();
    await deleteLocalUploadFiles(removedImageUrls);

    return res.json({
      success: true,
      message: 'Cập nhật bài đăng thành công',
      data: room,
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error('❌ [updateRoom Error]:', error);
    next(error);
  }
};

/**
 * DELETE /api/rooms/:id (Chủ trọ xóa bài)
 */
const deleteRoom = async (req, res, next) => {
  try {
    const room = await Room.findOne({
      where: { id: req.params.id, landlord_id: req.user.id },
    });

    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng trọ hoặc bạn không có quyền xóa',
      });
    }

    const existingImages = await RoomImage.findAll({
      where: { room_id: room.id },
      attributes: ['image_url'],
    });
    const imageUrlsToDelete = existingImages.map((img) => img.image_url);

    await room.destroy();
    await deleteLocalUploadFiles(imageUrlsToDelete);
    return res.json({
      success: true,
      message: 'Xóa bài đăng phòng trọ thành công',
    });
  } catch (error) {
    console.error('❌ [deleteRoom Error]:', error);
    next(error);
  }
};

/**
 * GET /api/rooms/landlord/my-rooms (Chủ trọ xem phòng của mình)
 */
const getMyRooms = async (req, res, next) => {
  try {
    const limitNum = Math.min(100, Math.max(1, parseInt(req.query && req.query.limit, 10) || 50));
    const pageNum = Math.max(1, parseInt(req.query && req.query.page, 10) || 1);
    const offset = (pageNum - 1) * limitNum;

    const rooms = await Room.findAll({
      where: { landlord_id: req.user.id },
      include: [
        {
          model: RoomImage,
          as: 'images',
          attributes: ['id', 'image_url', 'is_cover'],
        },
        {
          model: Amenity,
          as: 'amenities',
          attributes: ['id', 'name'],
          through: { attributes: [] },
          required: false,
        },
      ],
      order: [['created_at', 'DESC']],
      limit: limitNum,
      offset,
    });

    await attachReviewStats(rooms);
    return res.json({
      success: true,
      data: rooms.map(formatRoomForApp),
    });
  } catch (error) {
    console.error('❌ [getMyRooms Error]:', error);
    next(error);
  }
};

const haversineKm = (lat1, lng1, lat2, lng2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

/**
 * GET /api/rooms/compare?ids=id1,id2[&lat=...&lng=...]
 * So sánh 2 phòng trọ kèm điểm đánh giá tổng của chủ trọ (hỗ trợ cả phòng đã RENTED)
 */
const compareRooms = async (req, res, next) => {
  try {
    const rawIds = String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ids = Array.from(new Set(rawIds.map((s) => (/^\d+$/.test(s) ? Number(s) : NaN)).filter((n) => n > 0)));
    if (rawIds.length !== 2 || ids.length !== 2) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đúng 2 mã phòng hợp lệ khác nhau (ids=id1,id2)',
      });
    }

    const rooms = await Room.findAll({
      where: {
        id: { [Op.in]: ids },
        room_status: { [Op.ne]: 'HIDDEN' },
        approval_status: env.NODE_ENV === 'production'
          ? 'APPROVED'
          : { [Op.in]: ['APPROVED', 'PENDING'] },
      },
      include: [
        {
          model: User,
          as: 'landlord',
          attributes: ['id', 'full_name', 'avatar_url', 'phone_number'],
          include: [
            {
              model: LandlordUser,
              as: 'landlordProfile',
              attributes: ['phone_number', 'contact_address', 'identity_card_number'],
              required: false,
            },
          ],
        },
        {
          model: RoomImage,
          as: 'images',
          attributes: ['id', 'image_url', 'is_cover', 'display_order'],
        },
        {
          model: Amenity,
          as: 'amenities',
          attributes: ['id', 'name', 'icon_url'],
          through: { attributes: [] },
        },
      ],
    });

    if (rooms.length < 2) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy đủ 2 phòng trọ để so sánh',
      });
    }

    await attachReviewStats(rooms);

    // Tính rate sao tổng hợp của từng chủ trọ trên tất cả phòng của họ
    const landlordIds = Array.from(new Set(rooms.map((r) => Number(r.landlord_id)).filter((id) => id > 0)));
    const landlordStats = new Map();
    if (landlordIds.length > 0) {
      const landlordReviews = await Review.findAll({
        include: [{
          model: Room,
          as: 'room',
          where: { landlord_id: { [Op.in]: landlordIds } },
          attributes: ['landlord_id'],
          required: true,
        }],
        attributes: ['rating'],
      });
      for (const rev of landlordReviews) {
        const lid = Number(rev.room?.landlord_id);
        if (!lid) continue;
        const entry = landlordStats.get(lid) || { sum: 0, count: 0 };
        entry.sum += Number(rev.rating || 0);
        entry.count += 1;
        landlordStats.set(lid, entry);
      }
    }

    const refLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
    const refLng = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
    const hasRefCoords = Number.isFinite(refLat) && Number.isFinite(refLng)
      && Math.abs(refLat) <= 90 && Math.abs(refLng) <= 180;

    const byId = new Map();
    for (const room of rooms) {
      const formatted = formatRoomForApp(room);
      const plain = room.get ? room.get({ plain: true }) : room;
      if (formatted.landlord) {
        const lid = Number(plain.landlord_id);
        const stat = landlordStats.get(lid);
        formatted.landlord.average_rating = stat && stat.count > 0
          ? Math.round((stat.sum / stat.count) * 10) / 10
          : null;
        formatted.landlord.review_count = stat ? stat.count : 0;
        formatted.landlord.is_verified = Boolean(plain.landlord?.landlordProfile?.identity_card_number);
      }
      if (hasRefCoords && formatted.latitude && formatted.longitude) {
        formatted.distance_km = Math.round(haversineKm(refLat, refLng, formatted.latitude, formatted.longitude) * 100) / 100;
      }
      byId.set(Number(formatted.id), formatted);
    }

    const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
    return res.json({
      success: true,
      data: { rooms: ordered },
    });
  } catch (error) {
    console.error('❌ [compareRooms Error]:', error);
    next(error);
  }
};

module.exports = {
  resolveImageUrl,
  formatRoomForApp,
  buildRoomSearchQuery,
  getRooms,
  getRoomsOnMap,
  getRoomById,
  compareRooms,
  uploadRoomImages,
  createRoom,
  updateRoom,
  deleteRoom,
  getMyRooms,
};
