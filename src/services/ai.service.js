const env = require('../config/env');

const RESPONSE_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      room_id: { type: 'INTEGER' },
      match_score: { type: 'INTEGER' },
      match_tags: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
      ai_reason: { type: 'STRING' },
    },
    required: ['room_id', 'match_score', 'match_tags', 'ai_reason'],
  },
};

const pickSafeUserSummary = (userSummary = {}, mode = 'all') => ({
  mode,
  university: userSummary.university
    ? {
        short_name: userSummary.university.short_name || null,
        campus_name: userSummary.university.campus_name || null,
      }
    : null,
  budget_min: userSummary.budget_min ?? null,
  budget_max: userSummary.budget_max ?? null,
  preferred_districts: Array.isArray(userSummary.preferred_districts) ? userSummary.preferred_districts : [],
  preferred_room_types: Array.isArray(userSummary.preferred_room_types) ? userSummary.preferred_room_types : [],
  desired_amenities: Array.isArray(userSummary.desired_amenities) ? userSummary.desired_amenities : [],
  max_distance_km: userSummary.max_distance_km ?? 5.0,
  need_roommate: Boolean(userSummary.need_roommate),
  sleep_schedule: userSummary.sleep_schedule || null,
  smoking: Boolean(userSummary.smoking),
  pets: Boolean(userSummary.pets),
});

const sanitizeAiResults = (rawList, candidateIds, limit) => {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const valid = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const roomId = Number(item.room_id);
    if (!Number.isInteger(roomId) || !candidateIds.has(roomId) || seen.has(roomId)) continue;
    seen.add(roomId);

    const scoreNum = Number(item.match_score);
    const match_score = Number.isFinite(scoreNum)
      ? Math.min(100, Math.max(0, Math.round(scoreNum)))
      : 70;

    const match_tags = Array.isArray(item.match_tags)
      ? item.match_tags
          .map((t) => String(t || '').trim())
          .filter(Boolean)
          .slice(0, 3)
      : [];

    const ai_reason = String(item.ai_reason || '').trim().slice(0, 160);
    if (!ai_reason) continue;

    valid.push({ room_id: roomId, match_score, match_tags, ai_reason });
    if (valid.length >= limit) break;
  }

  return valid;
};

/**
 * Gọi Gemini API để xếp hạng lại Top ứng viên và sinh lý do đề xuất bằng tiếng Việt.
 * Trả về null nếu thiếu API key, timeout hoặc lỗi để tầng trên fallback về Stage 1.
 */
async function rerankRoomsWithAI({ userSummary, candidates, mode = 'all', limit = 10, fetchImpl = fetch }) {
  if (!env.GEMINI_API_KEY || !Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }

  const safeUser = pickSafeUserSummary(userSummary, mode);
  const compactCandidates = candidates.map((c) => ({
    id: Number(c.id),
    title: String(c.title || '').slice(0, 100),
    district: c.district || '',
    price: Math.round(Number(c.price) || 0),
    area_sqm: Number(c.area_sqm) || 0,
    room_type: c.room_type,
    max_occupants: Number(c.max_occupants) || 1,
    distance_km: c.distance_to_uni_km ?? null,
    amenities: Array.isArray(c.amenities) ? c.amenities.slice(0, 8) : [],
    description: String(c.description || '').slice(0, 180),
    base_score: c.base_score,
  }));

  const prompt = [
    'Bạn là trợ lý gợi ý phòng trọ sinh viên Avaroom.',
    `Hãy chọn và xếp hạng tối đa ${limit} phòng phù hợp nhất cho sinh viên từ danh sách ứng viên bên dưới (chế độ lọc: ${mode}).`,
    'Quy tắc bắt buộc:',
    '- Chỉ được dùng đúng room_id có trong danh sách ứng viên, không trùng lặp.',
    '- match_score từ 0 đến 100.',
    '- match_tags: tối đa 3 nhãn ngắn tiếng Việt (<= 28 ký tự/nhãn), ví dụ: "Cách trường 1.1km", "Hợp ngân sách", "Phù hợp ở ghép".',
    '- ai_reason: 1 câu tiếng Việt ngắn gọn (<= 160 ký tự) giải thích vì sao phòng hợp với nhu cầu tài khoản này.',
    `Hồ sơ nhu cầu: ${JSON.stringify(safeUser)}`,
    `Danh sách ứng viên: ${JSON.stringify(compactCandidates)}`,
  ].join('\n');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), env.AI_TIMEOUT_MS);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent?key=${env.GEMINI_API_KEY}`;
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
    });

    if (!response.ok) {
      console.warn(`⚠️ [AI Service] Gemini HTTP ${response.status}`);
      return null;
    }

    const body = await response.json();
    const rawText = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;

    const parsed = JSON.parse(rawText);
    const candidateIds = new Set(compactCandidates.map((c) => c.id));
    const sanitized = sanitizeAiResults(parsed, candidateIds, limit);

    return sanitized.length > 0 ? sanitized : null;
  } catch (err) {
    console.warn(`⚠️ [AI Service Fallback]: ${err.name === 'AbortError' ? 'Timeout' : err.message}`);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

module.exports = {
  rerankRoomsWithAI,
  pickSafeUserSummary,
  sanitizeAiResults,
};
