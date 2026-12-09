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
  RoommatePost,
} = require('../models');
const { formatRoomForApp } = require('../controllers/room.controller');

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

const normalizeViText = (input) => {
  if (input == null) return '';
  return String(input)
    .toLowerCase()
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizeDistrict = (input) =>
  normalizeViText(input)
    .replace(/^(quan|huyen|thi xa|thanh pho|tp)\s+/g, '')
    .trim();

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const NEGATION_PREFIX_RE = /(?:^|\s)(?:khong|cam|khong cho|khong duoc|mien|tranh)$/;

const hasUnnegatedPhrase = (corpus, rawPhrase) => {
  const phrase = normalizeViText(rawPhrase);
  if (!corpus || !phrase) return false;

  const isSelfNegated = /^(?:khong|cam)\s+/.test(phrase);
  const re = new RegExp(`(?:^|\\s)${escapeRegex(phrase)}(?=$|\\s)`, 'g');
  let match;
  while ((match = re.exec(corpus)) !== null) {
    if (isSelfNegated) return true;
    const before = corpus.slice(0, match.index).trimEnd();
    if (!NEGATION_PREFIX_RE.test(before)) {
      return true;
    }
  }
  return false;
};

const CONFLICT_PAIRS = [
  ['ngu som', ['ngu muon', 'thuc khuya']],
  ['ngu muon', ['ngu som']],
  ['thuc khuya', ['ngu som']],
  ['khong hut thuoc', ['cho hut thuoc', 'co hut thuoc', 'hut thuoc']],
  ['hut thuoc', ['khong hut thuoc', 'cam hut thuoc']],
  ['khong thu cung', ['cho nuoi thu cung', 'nuoi thu cung', 'cho nuoi pet', 'nuoi cho meo']],
  ['khong nuoi thu cung', ['cho nuoi thu cung', 'nuoi thu cung', 'cho nuoi pet', 'nuoi cho meo']],
  ['nuoi thu cung', ['khong thu cung', 'khong nuoi thu cung', 'cam thu cung']],
  ['yen tinh', ['on ao', 'tu tap', 'nhau nhet']],
  ['sach se', ['bua bon']],
];

const SYNONYM_GROUPS = [
  ['khong hut thuoc', 'cam hut thuoc', 'khong khoi thuoc'],
  ['khong thu cung', 'khong nuoi thu cung', 'cam thu cung'],
  ['nuoi thu cung', 'cho nuoi thu cung', 'cho nuoi pet', 'nuoi cho meo'],
  ['sach se', 'gon gang', 'ngan nap'],
  ['yen tinh', 'it on', 'khong on ao'],
  ['gio giac tu do', 'tu do gio giac', 'khong chung chu'],
  ['duoc nau an', 'cho nau an', 'nau an'],
  ['ngu muon', 'thuc khuya'],
];

const getSynonymsForHabit = (normalizedHabit) => {
  for (const group of SYNONYM_GROUPS) {
    if (group.includes(normalizedHabit)) return group;
  }
  return [normalizedHabit];
};

const getConflictsForHabit = (normalizedHabit) => {
  for (const [key, conflicts] of CONFLICT_PAIRS) {
    if (key === normalizedHabit) return conflicts;
  }
  return [];
};

const buildStudentHabits = (preference) => {
  const habits = [];
  const seen = new Set();
  const pushHabit = (raw) => {
    const norm = normalizeViText(raw);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      habits.push(norm);
    }
  };

  if (Array.isArray(preference?.habits)) {
    preference.habits.forEach(pushHabit);
  }
  if (preference?.sleep_schedule === 'EARLY') pushHabit('ngu som');
  else if (preference?.sleep_schedule === 'LATE' || preference?.sleep_schedule === 'NIGHT_OWL') pushHabit('ngu muon');

  if (preference && preference.smoking !== undefined) {
    pushHabit(preference.smoking ? 'hut thuoc' : 'khong hut thuoc');
  }
  if (preference?.pets) {
    pushHabit('nuoi thu cung');
  }
  return habits;
};

const scoreHabits = (roomPlain, studentHabits, activePosts = []) => {
  if (!Array.isArray(studentHabits) || studentHabits.length === 0) {
    return { habitBaseScore: 8, habitRatio: 0, habitMatched: false };
  }

  const parts = [];
  if (Array.isArray(roomPlain.lifestyle_tags)) {
    parts.push(...roomPlain.lifestyle_tags.map(normalizeViText));
  }
  for (const post of activePosts) {
    if (Array.isArray(post.lifestyle_tags)) {
      parts.push(...post.lifestyle_tags.map(normalizeViText));
    }
  }
  parts.push(normalizeViText(roomPlain.title));
  parts.push(normalizeViText(roomPlain.description));
  const corpus = parts.filter(Boolean).join('   ');

  let matchedWeight = 0;
  for (const habit of studentHabits) {
    const conflicts = getConflictsForHabit(habit);
    if (conflicts.some((c) => hasUnnegatedPhrase(corpus, c))) {
      matchedWeight -= 1.0;
      continue;
    }
    const synonyms = getSynonymsForHabit(habit);
    if (synonyms.some((s) => hasUnnegatedPhrase(corpus, s))) {
      matchedWeight += 1.0;
    }
  }

  const ratio = Math.max(-1, Math.min(1, matchedWeight / studentHabits.length));
  let habitBaseScore = 7;
  if (ratio > 0) habitBaseScore = 7 + ratio * 8;
  else if (ratio < 0) habitBaseScore = 7 + ratio * 7;

  return {
    habitBaseScore,
    habitRatio: ratio,
    habitMatched: ratio >= 0.5,
  };
};

const resolveRoomGender = (roomPlain, activePosts = []) => {
  const isSharedRoom =
    ['SHARED_ROOM', 'DORMITORY'].includes(roomPlain.room_type) || activePosts.length > 0;
  if (!isSharedRoom) {
    return { isSharedRoom: false, effectiveGender: 'ANY' };
  }

  const roomGender = String(roomPlain.gender_requirement || 'ANY').toUpperCase();
  if (roomGender === 'MALE' || roomGender === 'FEMALE') {
    return { isSharedRoom: true, effectiveGender: roomGender };
  }

  const sortedPosts = [...activePosts]
    .filter((p) => {
      const gp = String(p.gender_preference || 'ANY').toUpperCase();
      return gp === 'MALE' || gp === 'FEMALE';
    })
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

  const latestPostGender = sortedPosts.length > 0
    ? String(sortedPosts[0].gender_preference).toUpperCase()
    : 'ANY';

  return { isSharedRoom: true, effectiveGender: latestPostGender };
};

const isRoomAllowedByGender = (effectiveGender, studentGender) => {
  const target = String(studentGender || 'ANY').toUpperCase();
  if (target !== 'MALE' && target !== 'FEMALE') return true;
  if (effectiveGender === 'ANY') return true;
  return effectiveGender === target;
};

const getModeWeights = (mode) => {
  if (mode === 'near_university') {
    return { dist: 45, budget: 20, feature: 15, behavior: 10, habit: 10 };
  }
  return { dist: 30, budget: 25, feature: 15, behavior: 15, habit: 15 };
};

const getActiveRoomWhere = () => ({
  room_status: 'AVAILABLE',
  approval_status: env.NODE_ENV === 'production'
    ? 'APPROVED'
    : { [Op.in]: ['APPROVED', 'PENDING'] },
});

const scoreCandidateRoom = (roomPlain, context, mode = 'all') => {
  const {
    university,
    preference,
    behaviorDistricts = new Set(),
    savedRoomIds = new Set(),
    avgSavedPrice = null,
    activePostsByRoomId = new Map(),
    studentHabits = buildStudentHabits(preference),
  } = context;

  const weights = getModeWeights(mode);
  const price = Number(roomPlain.price) || 0;
  const maxOccupants = Math.max(1, Number(roomPlain.max_occupants) || 1);
  const isRoommateFlow = mode === 'roommate' || Boolean(preference?.need_roommate);
  const amenityNames = Array.isArray(roomPlain.amenities)
    ? roomPlain.amenities.map((a) => normalizeViText(a.name || a))
    : [];
  const activePosts = activePostsByRoomId.get(Number(roomPlain.id)) || [];

  const { isSharedRoom, effectiveGender } = resolveRoomGender(roomPlain, activePosts);
  const studentGender = String(preference?.preferred_roommate_gender || 'ANY').toUpperCase();
  const exactGenderMatch =
    isSharedRoom && (studentGender === 'MALE' || studentGender === 'FEMALE') && effectiveGender === studentGender;

  // 1. Khoảng cách tới trường (base 30đ -> scale theo mode)
  let distance_to_uni_km = null;
  let distBase = 15;
  const maxDist = Number(preference?.max_distance_km) || 5.0;

  if (
    university &&
    university.latitude != null &&
    university.longitude != null &&
    roomPlain.latitude != null &&
    roomPlain.longitude != null &&
    Number.isFinite(Number(university.latitude)) &&
    Number.isFinite(Number(university.longitude)) &&
    Number.isFinite(Number(roomPlain.latitude)) &&
    Number.isFinite(Number(roomPlain.longitude))
  ) {
    const rawDist = haversineKm(
      Number(university.latitude),
      Number(university.longitude),
      Number(roomPlain.latitude),
      Number(roomPlain.longitude)
    );
    distance_to_uni_km = Math.round(rawDist * 100) / 100;
    if (distance_to_uni_km <= maxDist) {
      distBase = 30 - (distance_to_uni_km / maxDist) * 10;
    } else if (distance_to_uni_km <= maxDist * 2) {
      distBase = Math.max(4, 19 - ((distance_to_uni_km - maxDist) / maxDist) * 13);
    } else {
      distBase = 2;
    }
  }
  const distanceScore = (distBase / 30) * weights.dist;

  // 2. Ngân sách (base 25đ -> scale theo mode)
  const effectivePrice = isRoommateFlow ? price / maxOccupants : price;
  const bMin = preference?.budget_min != null ? Number(preference.budget_min) : null;
  const bMax = preference?.budget_max != null ? Number(preference.budget_max) : avgSavedPrice;
  let budgetBase = 15;
  let budgetMatched = false;

  if (bMax != null && bMax > 0) {
    const minCheck = bMin != null ? bMin : 0;
    if (effectivePrice >= minCheck && effectivePrice <= bMax) {
      budgetBase = 25;
      budgetMatched = true;
    } else if (effectivePrice <= bMax * 1.2 && effectivePrice >= minCheck * 0.8) {
      budgetBase = 15;
    } else {
      budgetBase = 4;
    }
  } else if (bMin != null && bMin > 0) {
    if (effectivePrice >= bMin) {
      budgetBase = 25;
      budgetMatched = true;
    } else if (effectivePrice >= bMin * 0.8) {
      budgetBase = 15;
    } else {
      budgetBase = 4;
    }
  }
  const budgetScore = (budgetBase / 25) * weights.budget;

  // 3. Loại phòng, quận ưu tiên & tiện nghi (15đ cho mọi mode)
  let featureScore = 3;
  const prefTypes = Array.isArray(preference?.preferred_room_types) ? preference.preferred_room_types : [];
  if (prefTypes.includes(roomPlain.room_type)) {
    featureScore += 5;
  }
  const prefDistricts = Array.isArray(preference?.preferred_districts)
    ? preference.preferred_districts.map(normalizeDistrict).filter(Boolean)
    : [];
  const normRoomDistrict = normalizeDistrict(roomPlain.district);
  if (normRoomDistrict && prefDistricts.includes(normRoomDistrict)) {
    featureScore += 3;
  }
  const desiredAmenities = Array.isArray(preference?.desired_amenities)
    ? preference.desired_amenities.map(normalizeViText).filter(Boolean)
    : [];
  if (desiredAmenities.length > 0 && amenityNames.length > 0) {
    const hits = desiredAmenities.filter((want) => amenityNames.some((has) => has.includes(want))).length;
    featureScore += Math.min(4, Math.round((hits / desiredAmenities.length) * 4));
  }
  featureScore = Math.min(15, featureScore);

  // 4. Hành vi & ở ghép (base 15đ -> scale theo mode; không phạt PRIVATE_ROOM khi không ở ghép)
  let behaviorBase = isRoommateFlow ? 7 : 11;
  const roommateCapable = isSharedRoom || maxOccupants >= 2;
  if (isRoommateFlow) {
    if (['SHARED_ROOM', 'DORMITORY'].includes(roomPlain.room_type) || activePosts.length > 0) {
      behaviorBase += 5;
    } else if (maxOccupants >= 2) {
      behaviorBase += 3;
    } else {
      behaviorBase -= 5;
    }
  }
  if (exactGenderMatch) {
    behaviorBase += 2;
  }
  const rawDistrictLower = String(roomPlain.district || '').trim().toLowerCase();
  if (rawDistrictLower && behaviorDistricts.has(rawDistrictLower)) {
    behaviorBase += 2;
  }
  if (savedRoomIds.has(Number(roomPlain.id))) {
    behaviorBase -= 2;
  }
  behaviorBase = Math.min(15, Math.max(0, behaviorBase));
  const behaviorScore = (behaviorBase / 15) * weights.behavior;

  // 5. Thói quen — Habits (base 15đ -> scale theo mode)
  const { habitBaseScore, habitMatched } = scoreHabits(roomPlain, studentHabits, activePosts);
  const habitScore = (habitBaseScore / 15) * weights.habit;

  const match_score = Math.min(
    100,
    Math.max(0, Math.round(distanceScore + budgetScore + featureScore + behaviorScore + habitScore))
  );

  // Nhãn & lý do đề xuất rule-based
  const match_tags = [];
  if (distance_to_uni_km !== null) {
    match_tags.push(`Cách ${university.short_name || 'trường'} ${distance_to_uni_km}km`);
  }
  if (budgetMatched) {
    match_tags.push('Hợp ngân sách');
  }
  if (exactGenderMatch) {
    match_tags.push(effectiveGender === 'MALE' ? 'Ở ghép Nam' : 'Ở ghép Nữ');
  } else if (isRoommateFlow && roommateCapable) {
    match_tags.push(`Ở ghép tối đa ${maxOccupants} người`);
  }
  if (habitMatched) {
    match_tags.push('Hợp thói quen');
  }
  if (match_tags.length === 0 && roomPlain.district) {
    match_tags.push(roomPlain.district);
  }

  const reasonParts = [];
  if (distance_to_uni_km !== null) {
    reasonParts.push(`Cách ${university.short_name || 'trường'} ${distance_to_uni_km}km`);
  }
  if (exactGenderMatch) {
    reasonParts.push(effectiveGender === 'MALE' ? 'phù hợp ở ghép Nam' : 'phù hợp ở ghép Nữ');
  } else if (isRoommateFlow && roommateCapable) {
    reasonParts.push(`phù hợp ở ghép ${maxOccupants} người`);
  }
  if (budgetMatched) {
    reasonParts.push('giá thuê nằm trong ngân sách');
  }
  if (habitMatched) {
    reasonParts.push('hợp thói quen sinh hoạt');
  }
  if (reasonParts.length === 0) {
    reasonParts.push(`Khu vực ${roomPlain.district || 'thuận tiện đi lại'}`);
  }
  const rawReason = reasonParts.join(', ') + '.';
  const match_reason = rawReason.charAt(0).toUpperCase() + rawReason.slice(1);

  return {
    base_score: match_score,
    distance_to_uni_km,
    exact_gender_match: exactGenderMatch,
    gender_requirement: effectiveGender,
    match_tags: match_tags.slice(0, 3),
    match_reason,
    ai_reason: match_reason,
    score_breakdown: {
      distance: Math.round(distanceScore),
      budget: Math.round(budgetScore),
      feature: Math.round(featureScore),
      behavior: Math.round(behaviorScore),
      habit: Math.round(habitScore),
    },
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
      match_reason: item.match_reason || item.ai_reason || '',
      ai_reason: item.match_reason || item.ai_reason || '',
      gender_requirement: item.gender_requirement || formatted.gender_requirement || 'ANY',
      score_breakdown: item.score_breakdown || null,
    };
    result.push(formatted);
  }
  return result;
};

async function getRecommendedRooms({ userId, mode = 'all', limit = 25, refresh = false }) {
  const safeLimit = Math.min(25, Math.max(1, Number(limit) || 25));
  const cacheKey = `rec:${userId}:${mode}:${safeLimit}`;

  if (!refresh) {
    const cached = recommendationCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      const cachedIds = cached.items.map((i) => i.room_id);
      if (cachedIds.length === 0) {
        return {
          rooms: [],
          meta: { mode, ai_fallback: false, needs_preferences: false, cached: true },
        };
      }
      const freshRooms = await Room.findAll({
        where: { ...getActiveRoomWhere(), id: { [Op.in]: cachedIds } },
        include: roomIncludeConfig,
      });
      return {
        rooms: attachRecommendations(freshRooms, cached.items),
        meta: { mode, ai_fallback: false, needs_preferences: false, cached: true },
      };
    }
  }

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

  // Cold start: chưa thiết lập nhu cầu & chưa có hành vi -> trả phòng nổi bật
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
    if (rec.room?.district) behaviorDistricts.add(String(rec.room.district).trim().toLowerCase());
    if (rec.room?.price != null) behaviorPrices.push(Number(rec.room.price));
  }
  const avgSavedPrice = behaviorPrices.length > 0
    ? behaviorPrices.reduce((sum, p) => sum + p, 0) / behaviorPrices.length
    : null;

  // Lấy ứng viên khả dụng (tối đa 300 phòng mới/nổi bật nhất)
  const roomRows = await Room.findAll({
    where: getActiveRoomWhere(),
    include: roomIncludeConfig,
    order: [['is_featured', 'DESC'], ['created_at', 'DESC']],
    limit: 300,
  });

  const roomIds = roomRows.map((r) => Number(r.id)).filter(Boolean);
  const activePostsByRoomId = new Map();
  if (roomIds.length > 0 && RoommatePost && typeof RoommatePost.findAll === 'function') {
    const activePosts = await RoommatePost.findAll({
      where: {
        room_id: { [Op.in]: roomIds },
        status: 'ACTIVE',
      },
      attributes: ['id', 'room_id', 'gender_preference', 'lifestyle_tags', 'created_at'],
      order: [['created_at', 'DESC']],
    });
    for (const post of activePosts) {
      const plainPost = post.get ? post.get({ plain: true }) : post;
      const rid = Number(plainPost.room_id);
      if (!activePostsByRoomId.has(rid)) activePostsByRoomId.set(rid, []);
      activePostsByRoomId.get(rid).push(plainPost);
    }
  }

  const studentGender = String(preference?.preferred_roommate_gender || 'ANY').toUpperCase();
  const studentHabits = buildStudentHabits(preference);
  const context = {
    university,
    preference,
    behaviorDistricts,
    savedRoomIds,
    avgSavedPrice,
    activePostsByRoomId,
    studentHabits,
  };

  const scoredCandidates = [];
  for (const room of roomRows) {
    const plain = room.get ? room.get({ plain: true }) : room;
    const activePosts = activePostsByRoomId.get(Number(plain.id)) || [];
    const { isSharedRoom, effectiveGender } = resolveRoomGender(plain, activePosts);

    if (isSharedRoom && !isRoomAllowedByGender(effectiveGender, studentGender)) {
      continue;
    }

    const stage1 = scoreCandidateRoom(plain, context, mode);
    scoredCandidates.push({
      room,
      plain,
      ...stage1,
    });
  }

  scoredCandidates.sort((a, b) => {
    if (b.base_score !== a.base_score) return b.base_score - a.base_score;
    if (b.exact_gender_match !== a.exact_gender_match) return b.exact_gender_match ? 1 : -1;
    const distA = a.distance_to_uni_km != null ? a.distance_to_uni_km : Number.POSITIVE_INFINITY;
    const distB = b.distance_to_uni_km != null ? b.distance_to_uni_km : Number.POSITIVE_INFINITY;
    if (distA !== distB) return distA - distB;
    return new Date(b.plain.created_at || 0).getTime() - new Date(a.plain.created_at || 0).getTime();
  });

  const topCandidates = scoredCandidates.slice(0, safeLimit);
  if (topCandidates.length === 0) {
    return {
      rooms: [],
      meta: { mode, ai_fallback: false, needs_preferences: false, cached: false },
    };
  }

  const finalItems = topCandidates.map((c) => ({
    room_id: Number(c.plain.id),
    match_score: c.base_score,
    distance_to_uni_km: c.distance_to_uni_km,
    match_tags: c.match_tags,
    match_reason: c.match_reason,
    ai_reason: c.match_reason,
    gender_requirement: c.gender_requirement,
    score_breakdown: c.score_breakdown,
  }));

  setCachedRecommendation(cacheKey, {
    items: finalItems,
    expiresAt: Date.now() + env.AI_CACHE_TTL_SEC * 1000,
  });

  return {
    rooms: attachRecommendations(topCandidates.map((c) => c.room), finalItems),
    meta: { mode, ai_fallback: false, needs_preferences: false, cached: false },
  };
}

module.exports = {
  haversineKm,
  normalizeViText,
  normalizeDistrict,
  hasUnnegatedPhrase,
  buildStudentHabits,
  scoreHabits,
  resolveRoomGender,
  isRoomAllowedByGender,
  scoreCandidateRoom,
  getRecommendedRooms,
  invalidateUserRecommendationCache,
  clearAllRecommendationCache,
};
