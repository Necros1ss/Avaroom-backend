const { Room, RoomImage, Amenity, User, LandlordUser, RoomView } = require('../models');
const { Op, Sequelize } = require('sequelize');
const { sequelize } = require('../config/database');
const env = require('../config/env');

const AMENITY_RULES = [
  { key: 'has_wifi', keywords: ['wifi', 'mạng'] },
  { key: 'has_ac', keywords: ['điều hòa', 'máy lạnh', 'ac'] },
  { key: 'has_parking', keywords: ['giữ xe', 'đỗ xe', 'parking'] },
  { key: 'has_private_bathroom', keywords: ['vệ sinh', 'wc', 'bathroom'] },
  { key: 'has_kitchen', keywords: ['bếp', 'kitchen', 'nấu ăn'] },
  { key: 'has_security', keywords: ['an ninh', 'bảo vệ', 'camera'] },
];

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

/**
 * Format một record Room thành JSON khớp với model RoomResponse của Android app
 */
const formatRoomForApp = (room) => {
  const plain = room.get ? room.get({ plain: true }) : room;

  // Lấy danh sách ảnh
  const images = Array.isArray(plain.images) ? plain.images : [];
  const coverImg = images.find(img => img.is_cover) || images[0];
  const thumbnailUrl = coverImg ? coverImg.image_url : null;
  const imageUrls = images.map(img => img.image_url);

  // Ghép địa chỉ đầy đủ: số nhà + đường, phường/xã, quận/huyện, tỉnh/TP
  const addressParts = [plain.street_address, plain.ward, plain.district, plain.province].filter(Boolean);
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
    area: Number(plain.area_sqm) || 0,
    room_type: plain.room_type,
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

    const attributes = ['id', 'title', 'price', 'room_type', 'latitude', 'longitude', 'district', 'province'];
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
        thumbnail_url: cover ? cover.image_url : null,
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
 * POST /api/rooms (Chủ trọ đăng bài)
 */
const createRoom = async (req, res, next) => {
  try {
    const {
      title, description, price, deposit, area_sqm, max_occupants,
      province, district, ward, street_address, latitude, longitude,
      room_type, images, amenity_ids,
    } = req.body;

    if (!title || !price || !district || !street_address) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp tiêu đề, giá phòng, quận/huyện và địa chỉ cụ thể',
      });
    }

    const transaction = await sequelize.transaction();
    let newRoom;
    try {
      newRoom = await Room.create({
        landlord_id: req.user.id,
        title,
        description: description || '',
        price: Number(price),
        deposit: Number(deposit) || 0,
        area_sqm: Number(area_sqm) || 20,
        max_occupants: Number(max_occupants) || 2,
        province: province || 'TP. Hồ Chí Minh',
        district,
        ward: ward || '',
        street_address,
        latitude: Number(latitude) || 10.7769,
        longitude: Number(longitude) || 106.7009,
        room_type: room_type || 'PRIVATE_ROOM',
        room_status: 'AVAILABLE',
        approval_status: 'PENDING',
      }, { transaction });

      if (Array.isArray(images) && images.length > 0) {
        const imgRecords = images.map((url, idx) => ({
          room_id: newRoom.id,
          image_url: url,
          is_cover: idx === 0,
          display_order: idx,
        }));
        await RoomImage.bulkCreate(imgRecords, { transaction });
      }

      if (Array.isArray(amenity_ids) && amenity_ids.length > 0) {
        await newRoom.setAmenities(amenity_ids, { transaction });
      }

      await transaction.commit();
    } catch (txError) {
      await transaction.rollback();
      throw txError;
    }

    return res.status(201).json({
      success: true,
      message: 'Tạo bài đăng phòng trọ thành công! Bài đăng đang chờ duyệt.',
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
  try {
    const room = await Room.findOne({
      where: { id: req.params.id, landlord_id: req.user.id },
    });

    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng trọ hoặc bạn không có quyền sửa',
      });
    }

    const fields = [
      'title', 'description', 'price', 'deposit', 'area_sqm', 'max_occupants',
      'province', 'district', 'ward', 'street_address', 'latitude', 'longitude',
      'room_type', 'room_status',
    ];

    fields.forEach((f) => {
      if (req.body[f] !== undefined) room[f] = req.body[f];
    });

    await room.save();

    return res.json({
      success: true,
      message: 'Cập nhật bài đăng thành công',
      data: room,
    });
  } catch (error) {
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

    await room.destroy();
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
    const rooms = await Room.findAll({
      where: { landlord_id: req.user.id },
      include: [
        {
          model: RoomImage,
          as: 'images',
          attributes: ['id', 'image_url', 'is_cover'],
        },
      ],
      order: [['created_at', 'DESC']],
    });

    return res.json({
      success: true,
      data: rooms.map(formatRoomForApp),
    });
  } catch (error) {
    console.error('❌ [getMyRooms Error]:', error);
    next(error);
  }
};

module.exports = {
  formatRoomForApp,
  buildRoomSearchQuery,
  getRooms,
  getRoomsOnMap,
  getRoomById,
  createRoom,
  updateRoom,
  deleteRoom,
  getMyRooms,
};
