const test = require('node:test');
const assert = require('node:assert/strict');

const env = require('../src/config/env');
const models = require('../src/models');
const { rerankRoomsWithAI } = require('../src/services/ai.service');
const {
  haversineKm,
  scoreCandidateRoom,
  getRecommendedRooms,
  invalidateUserRecommendationCache,
  clearAllRecommendationCache,
} = require('../src/services/recommendation.service');

test('scoreCandidateRoom: ưu tiên phòng gần trường và chia tiền ở ghép đúng công thức', () => {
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
  assert.ok(nearScore.ai_reason.length > 0);
  assert.ok(haversineKm(10.7721, 106.6579, 10.7721, 106.6579) === 0);
});

test('rerankRoomsWithAI: lọc hallucination, không gửi PII và fallback null khi 429/timeout', async () => {
  const originalKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = 'unit-test-gemini-key';

  try {
    let capturedBody = null;
    const mockFetchOk = async (_url, opts) => {
      capturedBody = opts.body;
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      { room_id: 101, match_score: 95, match_tags: ['Gần trường'], ai_reason: 'Phù hợp nhất' },
                      { room_id: 101, match_score: 80, match_tags: ['Trùng'], ai_reason: 'Bị loại vì trùng' },
                      { room_id: 999, match_score: 99, match_tags: ['Ảo'], ai_reason: 'Hallucination ID' },
                    ]),
                  },
                ],
              },
            },
          ],
        }),
      };
    };

    const result = await rerankRoomsWithAI({
      userSummary: {
        email: 'secret@student.edu.vn',
        phone_number: '0909123456',
        student_code: 'SV2024',
        university: { short_name: 'UEH', campus_name: 'Cơ sở A' },
        budget_max: 3500000,
      },
      candidates: [{ id: 101, title: 'Phòng Q3', district: 'Quận 3', price: 3200000, room_type: 'PRIVATE_ROOM' }],
      mode: 'all',
      limit: 5,
      fetchImpl: mockFetchOk,
    });

    assert.equal(result.length, 1);
    assert.equal(result[0].room_id, 101);
    assert.equal(capturedBody.includes('secret@student.edu.vn'), false);
    assert.equal(capturedBody.includes('0909123456'), false);
    assert.equal(capturedBody.includes('SV2024'), false);

    // HTTP 429 -> trả null để fallback
    const rateLimited = await rerankRoomsWithAI({
      userSummary: { budget_max: 3000000 },
      candidates: [{ id: 101, title: 'Phòng Q3', district: 'Quận 3', price: 3200000, room_type: 'PRIVATE_ROOM' }],
      fetchImpl: async () => ({ ok: false, status: 429 }),
    });
    assert.equal(rateLimited, null);

    // AbortError / network throw -> trả null để fallback
    const errored = await rerankRoomsWithAI({
      userSummary: { budget_max: 3000000 },
      candidates: [{ id: 101, title: 'Phòng Q3', district: 'Quận 3', price: 3200000, room_type: 'PRIVATE_ROOM' }],
      fetchImpl: async () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        throw e;
      },
    });
    assert.equal(errored, null);
  } finally {
    env.GEMINI_API_KEY = originalKey;
  }
});

test('getRecommendedRooms: cache hit theo user và invalidateUserRecommendationCache xóa đúng user', async () => {
  clearAllRecommendationCache();
  const originalKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = ''; // dùng Stage 1 fallback

  const originals = {
    studentFindOne: models.StudentUser.findOne,
    prefFindOne: models.StudentPreference.findOne,
    savedFindAll: models.SavedRoom.findAll,
    viewFindAll: models.RoomView.findAll,
    roomFindAll: models.Room.findAll,
  };

  try {
    let roomQueryCount = 0;
    const mockRoom = {
      id: 55,
      landlord_id: 2,
      title: 'Phòng gần UEH',
      description: 'Thoáng mát',
      street_address: '10 Võ Văn Tần',
      ward: 'P6',
      district: 'Quận 3',
      province: 'TP.HCM',
      price: 3000000,
      area_sqm: 22,
      room_type: 'PRIVATE_ROOM',
      max_occupants: 2,
      latitude: 10.78,
      longitude: 106.69,
      room_status: 'AVAILABLE',
      images: [],
      amenities: [{ name: 'WiFi' }],
    };

    models.StudentUser.findOne = async () => ({
      university: { short_name: 'UEH', campus_name: 'A', latitude: 10.7834, longitude: 106.6946 },
    });
    models.StudentPreference.findOne = async () => ({
      budget_min: 2000000,
      budget_max: 3500000,
      preferred_districts: ['Quận 3'],
      preferred_room_types: ['PRIVATE_ROOM'],
      desired_amenities: ['wifi'],
      max_distance_km: 5,
      need_roommate: false,
    });
    models.SavedRoom.findAll = async () => [];
    models.RoomView.findAll = async () => [];
    models.Room.findAll = async () => {
      roomQueryCount++;
      return [mockRoom];
    };

    const firstU1 = await getRecommendedRooms({ userId: 1, mode: 'all', limit: 10 });
    assert.equal(firstU1.meta.cached, false);
    assert.equal(firstU1.meta.ai_fallback, true);
    assert.equal(firstU1.rooms.length, 1);

    const firstU2 = await getRecommendedRooms({ userId: 2, mode: 'all', limit: 10 });
    assert.equal(firstU2.meta.cached, false);

    // Hit cache cho user 1 & user 2
    const secondU1 = await getRecommendedRooms({ userId: 1, mode: 'all', limit: 10 });
    assert.equal(secondU1.meta.cached, true);
    assert.equal(roomQueryCount, 3);

    // Invalidate chỉ user 1 -> user 1 miss cache, user 2 vẫn hit cache
    invalidateUserRecommendationCache(1);
    const afterInvalidateU1 = await getRecommendedRooms({ userId: 1, mode: 'all', limit: 10 });
    const afterInvalidateU2 = await getRecommendedRooms({ userId: 2, mode: 'all', limit: 10 });

    assert.equal(afterInvalidateU1.meta.cached, false);
    assert.equal(afterInvalidateU2.meta.cached, true);
  } finally {
    env.GEMINI_API_KEY = originalKey;
    clearAllRecommendationCache();
    models.StudentUser.findOne = originals.studentFindOne;
    models.StudentPreference.findOne = originals.prefFindOne;
    models.SavedRoom.findAll = originals.savedFindAll;
    models.RoomView.findAll = originals.viewFindAll;
    models.Room.findAll = originals.roomFindAll;
  }
});
