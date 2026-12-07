const { Op } = require('sequelize');
const env = require('../config/env');
const {
  Room,
  RoomImage,
  Amenity,
  User,
  StudentUser,
  StudentPreference,
  University,
  SavedRoom,
  RoomView,
} = require('../models');
const { formatRoomForApp } = require('../controllers/room.controller');
const { rerankRoomsWithAI } = require('./ai.service');

// shortcut: bounded in-memory cache per Node process; move to Redis if horizontally scaling > 1 instance
const MAX_CACHE_ENTRIES = 500;
const recommendationCache = new Map();

const setCachedRecommendation = (key, value) => {
  if (recommendationCache.has(key)) {
    recommendationCache.delete(key);
  } else if (recommendationCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = recommendationCache.keys().next().value;
    if (oldestKey !== undefined) recommendationCache.delete(oldestKey);
  }
  recommendationCache.set(key, value);
};

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of recommendationCache.entries()) {
    if (!entry || entry.expiresAt <= now) {
      recommendationCache.delete(key);
    }
  }
}, 5 * 60 * 1000).unref();

const invalidateUserRecommendationCache = (userId) => {
  const prefix = `rec:${userId}:`;
  for (const key of recommendationCache.keys()) {
    if (key.startsWith(prefix)) {
      recommendationCache.delete(key);
    }
  }
};

const clearAllRecommendationCache = () => {
  recommendationCache.clear();
};

const toRad = (deg) => (deg * Math.PI) / 180;

const haversineKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const getActiveRoomWhere = () => ({
  room_status: 'AVAILABLE',
  approval_status: env.NODE_ENV === 'production'
    ? 'APPROVED'
    : { [Op.in]: ['APPROVED', 'PENDING'] },
});

const scoreCandidateRoom = (roomPlain, context, mode = 'all') => {
  const { university, preference, behaviorDistricts, savedRoomIds, avgSavedPrice } = context;
  const price = Number(roomPlain.price) || 0;
  const maxOccupants = Math.max(1, Number(roomPlain.max_occupants) || 1);
  const isRoommateFlow = mode === 'roommate' || Boolean(preference?.need_roommate);
  const amenityNames = Array.isArray(roomPlain.amenities)
    ? roomPlain.amenities.map((a) => String(a.name || a).toLowerCase())
    : [];

  // 1. Khoảng cách tới trường (35 điểm)
  let distance_to_uni_km = null;
  let distanceScore = 18;
  const maxDist = Number(preference?.max_distance_km) || 5.0;

  if (university && Number.isFinite(Number(roomPlain.latitude)) && Number.isFinite(Number(roomPlain.longitude))) {
    const rawDist = haversineKm(
      Number(university.latitude),
      Number(university.longitude),
      Number(roomPlain.latitude),
      Number(roomPlain.longitude)
    );
    distance_to_uni_km = Math.round(rawDist * 100) / 100;
    if (distance_to_uni_km <= maxDist) {
      distanceScore = 35 - (distance_to_uni_km / maxDist) * 12;
    } else if (distance_to_uni_km <= maxDist * 2) {
      distanceScore = Math.max(5, 22 - ((distance_to_uni_km - maxDist) / maxDist) * 15);
    } else {
      distanceScore = 2;
    }
  }

  // 2. Ngân sách (25 điểm) — chia đầu người nếu ở ghép
  const effectivePrice = isRoommateFlow ? price / maxOccupants : price;
  const bMin = preference?.budget_min != null ? Number(preference.budget_min) : null;
  const bMax = preference?.budget_max != null ? Number(preference.budget_max) : avgSavedPrice;
  let budgetScore = 15;
  let budgetMatched = false;

  if (bMax != null && bMax > 0) {
    const minCheck = bMin != null ? bMin : 0;
    if (effectivePrice >= minCheck && effectivePrice <= bMax) {
      budgetScore = 25;
      budgetMatched = true;
    } else if (effectivePrice <= bMax * 1.2 && effectivePrice >= minCheck * 0.8) {
      budgetScore = 15;
    } else {
      budgetScore = 4;
    }
  }

  // 3. Loại phòng & tiện nghi & quận ưu tiên (20 điểm)
  let featureScore = 8;
  const prefTypes = Array.isArray(preference?.preferred_room_types) ? preference.preferred_room_types : [];
  if (prefTypes.includes(roomPlain.room_type)) {
    featureScore += 6;
  }
  const prefDistricts = Array.isArray(preference?.preferred_districts)
    ? preference.preferred_districts.map((d) => String(d).toLowerCase())
    : [];
  const roomDistrict = String(roomPlain.district || '').toLowerCase();
  if (prefDistricts.some((d) => roomDistrict.includes(d) || d.includes(roomDistrict))) {
    featureScore += 4;
  }
  const desiredAmenities = Array.isArray(preference?.desired_amenities)
    ? preference.desired_amenities.map((a) => String(a).toLowerCase())
    : [];
  if (desiredAmenities.length > 0 && amenityNames.length > 0) {
    const hits = desiredAmenities.filter((want) => amenityNames.some((has) => has.includes(want))).length;
    featureScore += Math.min(6, Math.round((hits / desiredAmenities.length) * 6));
  }
  featureScore = Math.min(20, featureScore);

  // 4. Roommate & hành vi tương tác (20 điểm)
  let behaviorScore = 10;
  const roommateCapable = ['SHARED_ROOM', 'DORMITORY'].includes(roomPlain.room_type) || maxOccupants >= 2;
  if (isRoommateFlow) {
    if (['SHARED_ROOM', 'DORMITORY'].includes(roomPlain.room_type)) behaviorScore += 8;
    else if (maxOccupants >= 2) behaviorScore += 5;
    else behaviorScore -= 8;
  }
  if (behaviorDistricts.has(roomDistrict)) {
    behaviorScore += 4;
  }
  if (savedRoomIds.has(Number(roomPlain.id))) {
    behaviorScore -= 2; // giảm nhẹ phòng đã lưu để tăng độ đa dạng gợi ý mới
  }
  behaviorScore = Math.min(20, Math.max(0, behaviorScore));

  // Điều chỉnh trọng số nhẹ theo mode
  if (mode === 'near_university' && distance_to_uni_km !== null) {
    distanceScore = Math.min(45, distanceScore * 1.2);
  }

  const match_score = Math.min(100, Math.max(0, Math.round(distanceScore + budgetScore + featureScore + behaviorScore)));

  // Fallback tags & lý do khi không gọi AI
  const match_tags = [];
  if (distance_to_uni_km !== null) {
    match_tags.push(`Cách ${university.short_name || 'trường'} ${distance_to_uni_km}km`);
  }
  if (budgetMatched) {
    match_tags.push('Hợp ngân sách');
  }
  if (isRoommateFlow && roommateCapable) {
    match_tags.push(`Ở ghép tối đa ${maxOccupants} người`);
  }
  if (match_tags.length === 0 && roomPlain.district) {
    match_tags.push(roomPlain.district);
  }

  const reasonParts = [];
  if (distance_to_uni_km !== null) {
    reasonParts.push(`Cách ${university.short_name || 'trường'} ${distance_to_uni_km}km`);
  }
  if (isRoommateFlow && roommateCapable) {
    reasonParts.push(`phù hợp ở ghép ${maxOccupants} người`);
  } else if (budgetMatched) {
    reasonParts.push('giá thuê nằm trong ngân sách của bạn');
  } else {
    reasonParts.push(`khu vực ${roomPlain.district || 'thuận tiện đi lại'}`);
  }
  const ai_reason = reasonParts.join(', ') + '.';

  return {
    base_score: match_score,
    distance_to_uni_km,
    match_tags: match_tags.slice(0, 3),
    ai_reason: ai_reason.charAt(0).toUpperCase() + ai_reason.slice(1),
  };
};

const roomIncludeConfig = [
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
];

const attachRecommendations = (rooms, recItems) => {
  const byId = new Map(rooms.map((r) => [Number(r.id), r]));
  const result = [];
  for (const item of recItems) {
    const room = byId.get(Number(item.room_id));
    if (!room) continue;
    const formatted = formatRoomForApp(room);
    formatted.recommendation = {
      match_score: item.match_score,
      distance_to_uni_km: item.distance_to_uni_km ?? null,
      match_tags: item.match_tags || [],
      ai_reason: item.ai_reason || '',
    };
    result.push(formatted);
  }
  return result;
};

async function getRecommendedRooms({ userId, mode = 'all', limit = 10, refresh = false }) {
  const safeLimit = Math.min(20, Math.max(1, Number(limit) || 10));
  const cacheKey = `rec:${userId}:${mode}:${safeLimit}`;

  if (!refresh) {
    const cached = recommendationCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      const cachedIds = cached.items.map((i) => i.room_id);
      if (cachedIds.length === 0) {
        return {
          rooms: [],
          meta: { mode, ai_fallback: cached.ai_fallback, needs_preferences: false, cached: true },
        };
      }
      const freshRooms = await Room.findAll({
        where: { ...getActiveRoomWhere(), id: { [Op.in]: cachedIds } },
        include: roomIncludeConfig,
      });
      return {
        rooms: attachRecommendations(freshRooms, cached.items),
        meta: { mode, ai_fallback: cached.ai_fallback, needs_preferences: false, cached: true },
      };
    }
  }

  // Nạp ngữ cảnh tài khoản (không nạp PII vào AI)
  const [studentProfile, preference, savedRooms, recentViews] = await Promise.all([
    StudentUser.findOne({
      where: { user_id: userId },
      include: [{ model: University, as: 'university', required: false }],
    }),
    StudentPreference.findOne({ where: { user_id: userId } }),
    SavedRoom.findAll({
      where: { student_id: userId },
      include: [{ model: Room, as: 'room', attributes: ['id', 'price', 'district'], required: false }],
      order: [['created_at', 'DESC']],
      limit: 10,
    }),
    RoomView.findAll({
      where: { user_id: userId },
      include: [{ model: Room, as: 'room', attributes: ['id', 'price', 'district'], required: false }],
      order: [['viewed_at', 'DESC']],
      limit: 20,
    }),
  ]);

  const university = studentProfile?.university || null;
  const hasExplicitPref = Boolean(preference || university);
  const hasBehavior = savedRooms.length > 0 || recentViews.length > 0;

  // Cold start: chưa thiết lập nhu cầu & chưa có hành vi -> trả phòng nổi bật, bỏ qua Stage 2
  if (!hasExplicitPref && !hasBehavior) {
    const featuredRooms = await Room.findAll({
      where: getActiveRoomWhere(),
      include: roomIncludeConfig,
      order: [['is_featured', 'DESC'], ['created_at', 'DESC']],
      limit: safeLimit,
    });
    return {
      rooms: featuredRooms.map((r) => ({ ...formatRoomForApp(r), recommendation: null })),
      meta: { mode, ai_fallback: false, needs_preferences: true, cached: false },
    };
  }

  const savedRoomIds = new Set(savedRooms.map((s) => Number(s.room_id)));
  const behaviorDistricts = new Set();
  const behaviorPrices = [];
  for (const rec of [...savedRooms, ...recentViews]) {
    if (rec.room?.district) behaviorDistricts.add(String(rec.room.district).toLowerCase());
    if (rec.room?.price != null) behaviorPrices.push(Number(rec.room.price));
  }
  const avgSavedPrice = behaviorPrices.length > 0
    ? behaviorPrices.reduce((sum, p) => sum + p, 0) / behaviorPrices.length
    : null;

  const context = { university, preference, behaviorDistricts, savedRoomIds, avgSavedPrice };

  // Stage 1: Lấy ứng viên khả dụng (giới hạn 100 phòng mới/nổi bật nhất để chấm điểm nhanh)
  const roomRows = await Room.findAll({
    where: getActiveRoomWhere(),
    include: roomIncludeConfig,
    order: [['is_featured', 'DESC'], ['created_at', 'DESC']],
    limit: 100,
  });

  const scoredCandidates = roomRows
    .map((room) => {
      const plain = room.get ? room.get({ plain: true }) : room;
      const stage1 = scoreCandidateRoom(plain, context, mode);
      return {
        room,
        plain,
        ...stage1,
      };
    })
    .sort((a, b) => b.base_score - a.base_score)
    .slice(0, 25);

  if (scoredCandidates.length === 0) {
    return {
      rooms: [],
      meta: { mode, ai_fallback: false, needs_preferences: false, cached: false },
    };
  }

  // Stage 2: Gọi Gemini rerank + sinh lý do (có timeout + fallback)
  const aiPayloadCandidates = scoredCandidates.map((c) => ({
    id: c.plain.id,
    title: c.plain.title,
    district: c.plain.district,
    price: c.plain.price,
    area_sqm: c.plain.area_sqm,
    room_type: c.plain.room_type,
    max_occupants: c.plain.max_occupants,
    distance_to_uni_km: c.distance_to_uni_km,
    amenities: Array.isArray(c.plain.amenities) ? c.plain.amenities.map((a) => a.name) : [],
    description: c.plain.description,
    base_score: c.base_score,
  }));

  const userSummary = {
    university: university ? { short_name: university.short_name, campus_name: university.campus_name } : null,
    budget_min: preference?.budget_min != null ? Number(preference.budget_min) : null,
    budget_max: preference?.budget_max != null ? Number(preference.budget_max) : avgSavedPrice,
    preferred_districts: preference?.preferred_districts || [],
    preferred_room_types: preference?.preferred_room_types || [],
    desired_amenities: preference?.desired_amenities || [],
    max_distance_km: preference ? Number(preference.max_distance_km) : 5.0,
    need_roommate: Boolean(preference?.need_roommate || mode === 'roommate'),
    sleep_schedule: preference?.sleep_schedule || null,
    smoking: Boolean(preference?.smoking),
    pets: Boolean(preference?.pets),
  };

  const aiResults = await rerankRoomsWithAI({
    userSummary,
    candidates: aiPayloadCandidates,
    mode,
    limit: safeLimit,
  });

  const stage1ById = new Map(scoredCandidates.map((c) => [Number(c.plain.id), c]));
  let finalItems;
  let aiFallback = false;

  if (aiResults && aiResults.length > 0) {
    const usedIds = new Set();
    finalItems = aiResults.map((aiItem) => {
      usedIds.add(aiItem.room_id);
      const s1 = stage1ById.get(aiItem.room_id);
      return {
        room_id: aiItem.room_id,
        match_score: aiItem.match_score,
        distance_to_uni_km: s1 ? s1.distance_to_uni_km : null,
        match_tags: aiItem.match_tags.length > 0 ? aiItem.match_tags : (s1?.match_tags || []),
        ai_reason: aiItem.ai_reason,
      };
    });

    // Bù thêm từ Stage 1 nếu AI trả ít hơn limit
    for (const c of scoredCandidates) {
      if (finalItems.length >= safeLimit) break;
      const id = Number(c.plain.id);
      if (usedIds.has(id)) continue;
      usedIds.add(id);
      finalItems.push({
        room_id: id,
        match_score: c.base_score,
        distance_to_uni_km: c.distance_to_uni_km,
        match_tags: c.match_tags,
        ai_reason: c.ai_reason,
      });
    }
  } else {
    aiFallback = true;
    finalItems = scoredCandidates.slice(0, safeLimit).map((c) => ({
      room_id: Number(c.plain.id),
      match_score: c.base_score,
      distance_to_uni_km: c.distance_to_uni_km,
      match_tags: c.match_tags,
      ai_reason: c.ai_reason,
    }));
  }

  setCachedRecommendation(cacheKey, {
    items: finalItems,
    ai_fallback: aiFallback,
    expiresAt: Date.now() + env.AI_CACHE_TTL_SEC * 1000,
  });

  return {
    rooms: attachRecommendations(scoredCandidates.map((c) => c.room), finalItems),
    meta: { mode, ai_fallback: aiFallback, needs_preferences: false, cached: false },
  };
}

module.exports = {
  haversineKm,
  scoreCandidateRoom,
  getRecommendedRooms,
  invalidateUserRecommendationCache,
  clearAllRecommendationCache,
};
