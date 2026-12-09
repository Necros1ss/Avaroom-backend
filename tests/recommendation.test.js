const test = require('node:test');
const assert = require('node:assert/strict');

const models = require('../src/models');
const {
  haversineKm,
  hasUnnegatedPhrase,
  scoreHabits,
  resolveRoomGender,
  isRoomAllowedByGender,
  scoreCandidateRoom,
  getRecommendedRooms,
  invalidateUserRecommendationCache,
  clearAllRecommendationCache,
} = require('../src/services/recommendation.service');

test('scoreCandidateRoom: ưu tiên gần trường, chia tiền ở ghép và không phạt PRIVATE_ROOM khi không ở ghép', () => {
  const university = { short_name: 'HCMUT', latitude: 10.7721, longitude: 106.6579 };
  const preference = {
    budget_min: 1500000,
    budget_max: 2500000,
    preferred_districts: ['Quận 10'],
    preferred_room_types: ['SHARED_ROOM'],
    desired_amenities: ['wifi'],
    max_distance_km: 3,
    need_roommate: true,
  };
  const context = {
    university,
    preference,
    behaviorDistricts: new Set(['quận 10']),
    savedRoomIds: new Set(),
    avgSavedPrice: null,
    activePostsByRoomId: new Map(),
    studentHabits: [],
  };

  const nearSharedRoom = {
    id: 10,
    district: 'Quận 10',
    price: 4200000, // chia 2 người = 2.1tr -> khớp ngân sách 1.5-2.5tr
    room_type: 'SHARED_ROOM',
    max_occupants: 2,
    latitude: 10.774,
    longitude: 106.66,
    amenities: [{ name: 'WiFi miễn phí' }],
  };

  const farExpensiveRoom = {
    id: 11,
    district: 'Quận 7',
    price: 8000000,
    room_type: 'PRIVATE_ROOM',
    max_occupants: 1,
    latitude: 10.73,
    longitude: 106.72,
    amenities: [],
  };

  const nearScore = scoreCandidateRoom(nearSharedRoom, context, 'roommate');
  const farScore = scoreCandidateRoom(farExpensiveRoom, context, 'roommate');

  assert.ok(nearScore.distance_to_uni_km < 1);
  assert.ok(nearScore.base_score > farScore.base_score);
  assert.ok(nearScore.match_tags.some((t) => t.includes('HCMUT')));
  assert.ok(nearScore.match_reason.length > 0);
  assert.equal(haversineKm(10.7721, 106.6579, 10.7721, 106.6579), 0);

  // Khi sinh viên thuê phòng riêng (need_roommate = false), PRIVATE_ROOM không bị phạt behavior
  const privatePrefContext = {
    ...context,
    preference: { ...preference, preferred_room_types: ['PRIVATE_ROOM'], need_roommate: false },
  };
  const privateRoomScore = scoreCandidateRoom(
    { ...nearSharedRoom, id: 12, room_type: 'PRIVATE_ROOM', price: 2200000, max_occupants: 1 },
    privatePrefContext,
    'all'
  );
  assert.equal(privateRoomScore.score_breakdown.behavior, 13); // base 11 + behaviorDistricts 2
});

test('scoreCandidateRoom: chuẩn hóa quận không nhầm Quận 1 với Quận 10, hỗ trợ chỉ budget_min và mode near_university không bão hòa', () => {
  const university = { short_name: 'HCMUT', latitude: 10.7721, longitude: 106.6579 };
  const context = {
    university,
    preference: {
      budget_min: 2000000,
      budget_max: null,
      preferred_districts: ['Quận 10'],
      preferred_room_types: ['PRIVATE_ROOM'],
      desired_amenities: [],
      max_distance_km: 5,
      need_roommate: false,
    },
    behaviorDistricts: new Set(),
    savedRoomIds: new Set(),
    avgSavedPrice: null,
    activePostsByRoomId: new Map(),
    studentHabits: [],
  };

  const q10 = scoreCandidateRoom(
    { id: 1, district: 'Quận 10', price: 2500000, room_type: 'PRIVATE_ROOM', latitude: 10.7721, longitude: 106.6579, amenities: [] },
    context,
    'near_university'
  );
  const q1 = scoreCandidateRoom(
    { id: 2, district: 'Quận 1', price: 2500000, room_type: 'PRIVATE_ROOM', latitude: 10.7721, longitude: 106.6579, amenities: [] },
    context,
    'near_university'
  );

  assert.equal(q10.score_breakdown.feature - q1.score_breakdown.feature, 3);
  assert.equal(q10.score_breakdown.budget, 20); // budget_min khớp -> 25/25 * 20
  assert.ok(q10.base_score < 100); // không bị bão hòa ở 100 khi thiếu thói quen/hành vi
});

test('scoreHabits & hasUnnegatedPhrase: chống bẫy phủ định ngược và không dương tính giả ngu som vs ngu muon', () => {
  assert.equal(hasUnnegatedPhrase('phong khong cho hut thuoc', 'cho hut thuoc'), false);
  assert.equal(hasUnnegatedPhrase('phong khong cho hut thuoc', 'hut thuoc'), false);
  assert.equal(hasUnnegatedPhrase('phong khong cho hut thuoc', 'khong hut thuoc'), false);
  assert.equal(hasUnnegatedPhrase('phong cam hut thuoc', 'cam hut thuoc'), true);

  // Mô tả "không cho hút thuốc" + "ngủ sớm" -> khớp 100% sinh viên ["khong hut thuoc", "ngu som"]
  const matched = scoreHabits(
    { title: 'Phòng yên tĩnh', description: 'Phòng không hút thuốc, mọi người ngủ sớm', lifestyle_tags: ['không hút thuốc'] },
    ['khong hut thuoc', 'ngu som']
  );
  assert.equal(matched.habitBaseScore, 15);
  assert.equal(matched.habitMatched, true);

  // Mô tả "không cho hút thuốc" không bị Bước 1 bắt nhầm xung đột với "cho hút thuốc"
  const noFalseConflict = scoreHabits(
    { title: 'Phòng trọ sạch', description: 'Quy định không cho hút thuốc trong phòng', lifestyle_tags: [] },
    ['khong hut thuoc']
  );
  assert.equal(noFalseConflict.habitBaseScore, 7); // không khớp trực tiếp "khong hut thuoc" nhưng chắc chắn không bị trừ xuống 0

  // "ngu som" vs "ngu muon" -> xung đột (0đ < 7đ không thông tin)
  const conflict = scoreHabits(
    { title: 'Phòng tự do', description: 'Bạn cùng phòng hay ngủ muộn', lifestyle_tags: ['ngủ muộn'] },
    ['ngu som']
  );
  const neutral = scoreHabits(
    { title: 'Phòng bình thường', description: 'Gần chợ', lifestyle_tags: [] },
    ['ngu som']
  );
  assert.equal(conflict.habitBaseScore, 0);
  assert.equal(neutral.habitBaseScore, 7);
  assert.ok(conflict.habitBaseScore < neutral.habitBaseScore);
  assert.ok(neutral.habitBaseScore < matched.habitBaseScore);
});

test('resolveRoomGender & isRoomAllowedByGender: phòng ANY có >= 2 RoommatePost ACTIVE lấy bài mới nhất và lọc đúng giới tính', () => {
  const olderFemale = { gender_preference: 'FEMALE', created_at: '2026-12-01T10:00:00Z' };
  const newerMale = { gender_preference: 'MALE', created_at: '2026-12-05T10:00:00Z' };
  const resolved = resolveRoomGender({ room_type: 'SHARED_ROOM', gender_requirement: 'ANY' }, [olderFemale, newerMale]);

  assert.equal(resolved.isSharedRoom, true);
  assert.equal(resolved.effectiveGender, 'MALE');
  assert.equal(isRoomAllowedByGender('MALE', 'MALE'), true);
  assert.equal(isRoomAllowedByGender('MALE', 'FEMALE'), false);
  assert.equal(isRoomAllowedByGender('ANY', 'FEMALE'), true);
});

test('getRecommendedRooms: trả tối đa 25 phòng rule-based, lọc giới tính, ưu tiên khớp giới tính trên ANY và cache theo user', async () => {
  clearAllRecommendationCache();

  const originals = {
    studentFindOne: models.StudentUser.findOne,
    prefFindOne: models.StudentPreference.findOne,
    savedFindAll: models.SavedRoom.findAll,
    viewFindAll: models.RoomView.findAll,
    roomFindAll: models.Room.findAll,
    postFindAll: models.RoommatePost.findAll,
  };

  try {
    let roomQueryCount = 0;
    const baseRoom = {
      landlord_id: 2,
      description: 'Thoáng mát, không hút thuốc',
      street_address: '10 Võ Văn Tần',
      ward: 'P6',
      district: 'Quận 3',
      province: 'TP.HCM',
      price: 3000000,
      area_sqm: 22,
      max_occupants: 2,
      latitude: 10.78,
      longitude: 106.69,
      room_status: 'AVAILABLE',
      images: [],
      amenities: [{ name: 'WiFi' }],
      lifestyle_tags: ['không hút thuốc'],
      created_at: '2026-12-08T10:00:00Z',
    };

    const mockRooms = [
      { ...baseRoom, id: 1, title: 'Ở ghép Nữ (bị loại)', room_type: 'SHARED_ROOM', gender_requirement: 'FEMALE' },
      { ...baseRoom, id: 2, title: 'Ở ghép ANY', room_type: 'SHARED_ROOM', gender_requirement: 'ANY' },
      { ...baseRoom, id: 3, title: 'Ở ghép Nam (ưu tiên)', room_type: 'SHARED_ROOM', gender_requirement: 'MALE' },
      ...Array.from({ length: 28 }, (_, idx) => ({
        ...baseRoom,
        id: 100 + idx,
        title: `Phòng riêng #${idx + 1}`,
        room_type: 'PRIVATE_ROOM',
        gender_requirement: 'ANY',
      })),
    ];

    models.StudentUser.findOne = async () => ({
      university: { short_name: 'UEH', campus_name: 'A', latitude: 10.7834, longitude: 106.6946 },
    });
    models.StudentPreference.findOne = async () => ({
      budget_min: 1000000,
      budget_max: 3500000,
      preferred_districts: ['Quận 3'],
      preferred_room_types: ['SHARED_ROOM'],
      desired_amenities: ['wifi'],
      max_distance_km: 5,
      need_roommate: true,
      preferred_roommate_gender: 'MALE',
      habits: ['không hút thuốc'],
    });
    models.SavedRoom.findAll = async () => [];
    models.RoomView.findAll = async () => [];
    models.RoommatePost.findAll = async () => [];
    models.Room.findAll = async () => {
      roomQueryCount++;
      return mockRooms;
    };

    const firstU1 = await getRecommendedRooms({ userId: 1, mode: 'all', limit: 25 });
    assert.equal(firstU1.meta.cached, false);
    assert.equal(firstU1.meta.ai_fallback, false);
    assert.equal(firstU1.rooms.length, 25);
    assert.equal(firstU1.rooms.some((r) => r.id === 1), false); // Phòng Nữ bị lọc bỏ
    assert.equal(firstU1.rooms[0].id, 3); // Ở ghép Nam đứng trên ANY

    const firstU2 = await getRecommendedRooms({ userId: 2, mode: 'all', limit: 25 });
    assert.equal(firstU2.meta.cached, false);

    const secondU1 = await getRecommendedRooms({ userId: 1, mode: 'all', limit: 25 });
    assert.equal(secondU1.meta.cached, true);
    assert.equal(roomQueryCount, 3);

    invalidateUserRecommendationCache(1);
    const afterInvalidateU1 = await getRecommendedRooms({ userId: 1, mode: 'all', limit: 25 });
    const afterInvalidateU2 = await getRecommendedRooms({ userId: 2, mode: 'all', limit: 25 });

    assert.equal(afterInvalidateU1.meta.cached, false);
    assert.equal(afterInvalidateU2.meta.cached, true);
  } finally {
    clearAllRecommendationCache();
    models.StudentUser.findOne = originals.studentFindOne;
    models.StudentPreference.findOne = originals.prefFindOne;
    models.SavedRoom.findAll = originals.savedFindAll;
    models.RoomView.findAll = originals.viewFindAll;
    models.Room.findAll = originals.roomFindAll;
    models.RoommatePost.findAll = originals.postFindAll;
  }
});
