const { Room, RoomImage, Amenity, User, SavedRoom, StudentUser, StudentPreference, University } = require('../models');
const { sequelize } = require('../config/database');
const { formatRoomForApp } = require('./room.controller');
const { invalidateUserRecommendationCache, normalizeViText } = require('../services/recommendation.service');
const { extractTextFromBuffer } = require('../services/ocr.service');

/**
 * GET /api/student/saved-rooms
 * Lấy danh sách các phòng trọ mà sinh viên đã lưu
 */
const getSavedRooms = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { page = 1, limit = 10 } = req.query;

    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const offset = (pageNum - 1) * limitNum;

    const { count, rows: savedRecords } = await SavedRoom.findAndCountAll({
      where: { student_id: studentId },
      include: [
        {
          model: Room,
          as: 'room',
          include: [
            {
              model: RoomImage,
              as: 'images',
              attributes: ['id', 'image_url', 'is_cover', 'display_order'],
            },
            {
              model: Amenity,
              as: 'amenities',
              attributes: ['id', 'name'],
              through: { attributes: [] },
            },
            {
              model: User,
              as: 'landlord',
              attributes: ['id', 'full_name', 'avatar_url', 'phone_number'],
            },
          ],
        },
      ],
      order: [['created_at', 'DESC']],
      limit: limitNum,
      offset,
      distinct: true,
    });

    const data = savedRecords
      .filter(record => record.room)
      .map(record => {
        const roomData = formatRoomForApp(record.room);
        return {
          saved_id: record.id,
          saved_at: record.created_at,
          ...roomData,
        };
      });

    return res.json({
      success: true,
      total: count,
      page: pageNum,
      totalPages: Math.ceil(count / limitNum),
      data,
    });
  } catch (error) {
    console.error('❌ [getSavedRooms Error]:', error);
    next(error);
  }
};

/**
 * POST /api/student/saved-rooms/:roomId
 * Lưu phòng trọ vào danh sách yêu thích
 */
const saveRoom = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { roomId } = req.params;

    // Kiểm tra phòng có tồn tại không
    const room = await Room.findByPk(roomId);
    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Phòng trọ không tồn tại',
      });
    }

    // Kiểm tra đã lưu trước đó chưa
    const existing = await SavedRoom.findOne({
      where: {
        student_id: studentId,
        room_id: roomId,
      },
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'Bạn đã lưu phòng trọ này trước đó',
      });
    }

    const saved = await SavedRoom.create({
      student_id: studentId,
      room_id: roomId,
    });
    invalidateUserRecommendationCache(studentId);

    return res.status(201).json({
      success: true,
      message: 'Lưu phòng trọ thành công',
      data: saved,
    });
  } catch (error) {
    console.error('❌ [saveRoom Error]:', error);
    next(error);
  }
};

/**
 * DELETE /api/student/saved-rooms/:roomId
 * Bỏ lưu phòng trọ
 */
const removeSavedRoom = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { roomId } = req.params;

    const saved = await SavedRoom.findOne({
      where: {
        student_id: studentId,
        room_id: roomId,
      },
    });

    if (!saved) {
      return res.status(404).json({
        success: false,
        message: 'Phòng trọ này chưa được lưu trong danh sách của bạn',
      });
    }

    await saved.destroy();
    invalidateUserRecommendationCache(studentId);

    return res.json({
      success: true,
      message: 'Đã xóa phòng trọ khỏi danh sách đã lưu',
    });
  } catch (error) {
    console.error('❌ [removeSavedRoom Error]:', error);
    next(error);
  }
};

/**
 * GET /api/student/saved-rooms/check/:roomId
 * Kiểm tra xem phòng này đã được sinh viên lưu hay chưa
 */
const checkIsSaved = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const { roomId } = req.params;

    const saved = await SavedRoom.findOne({
      where: {
        student_id: studentId,
        room_id: roomId,
      },
    });

    return res.json({
      success: true,
      is_saved: !!saved,
    });
  } catch (error) {
    console.error('❌ [checkIsSaved Error]:', error);
    next(error);
  }
};

/**
 * GET /api/student/preferences
 * Lấy cấu hình nhu cầu tìm trọ & ở ghép của sinh viên
 */
const getPreferences = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const [preference, studentProfile] = await Promise.all([
      StudentPreference.findOne({ where: { user_id: studentId } }),
      StudentUser.findOne({
        where: { user_id: studentId },
        include: [{ model: University, as: 'university', required: false }],
      }),
    ]);

    return res.json({
      success: true,
      data: {
        university_id: studentProfile ? studentProfile.university_id : null,
        university: studentProfile ? studentProfile.university || null : null,
        budget_min: preference && preference.budget_min !== null ? Number(preference.budget_min) : null,
        budget_max: preference && preference.budget_max !== null ? Number(preference.budget_max) : null,
        preferred_districts: preference ? preference.preferred_districts || [] : [],
        preferred_room_types: preference ? preference.preferred_room_types || [] : [],
        desired_amenities: preference ? preference.desired_amenities || [] : [],
        max_distance_km: preference ? Number(preference.max_distance_km) : 5.0,
        need_roommate: preference ? Boolean(preference.need_roommate) : false,
        preferred_roommate_gender: preference ? preference.preferred_roommate_gender : 'ANY',
        sleep_schedule: preference ? preference.sleep_schedule : null,
        smoking: preference ? Boolean(preference.smoking) : false,
        pets: preference ? Boolean(preference.pets) : false,
        habits: preference && Array.isArray(preference.habits) ? preference.habits : [],
      },
    });
  } catch (error) {
    console.error('❌ [getPreferences Error]:', error);
    next(error);
  }
};

/**
 * PUT /api/student/preferences
 * Cập nhật nhu cầu tìm trọ & trường học, đồng thời xóa cache đề xuất AI
 */
const updatePreferences = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const studentId = req.user.id;
    const {
      university_id,
      budget_min,
      budget_max,
      preferred_districts,
      preferred_room_types,
      desired_amenities,
      max_distance_km,
      need_roommate,
      preferred_roommate_gender,
      sleep_schedule,
      smoking,
      pets,
      habits,
    } = req.body;

    if (university_id !== undefined) {
      if (university_id !== null) {
        const uni = await University.findByPk(university_id, { transaction });
        if (!uni) {
          await transaction.rollback();
          return res.status(404).json({
            success: false,
            message: 'Không tìm thấy trường đại học đã chọn',
          });
        }
      }
      const [studentProfile] = await StudentUser.findOrCreate({
        where: { user_id: studentId },
        defaults: { user_id: studentId, university_id },
        transaction,
      });
      if (studentProfile.university_id !== university_id) {
        studentProfile.university_id = university_id;
        await studentProfile.save({ transaction });
      }
    }

    const prefUpdates = {};
    if (budget_min !== undefined) prefUpdates.budget_min = budget_min;
    if (budget_max !== undefined) prefUpdates.budget_max = budget_max;
    if (preferred_districts !== undefined) prefUpdates.preferred_districts = preferred_districts;
    if (preferred_room_types !== undefined) prefUpdates.preferred_room_types = preferred_room_types;
    if (desired_amenities !== undefined) prefUpdates.desired_amenities = desired_amenities;
    if (max_distance_km !== undefined) prefUpdates.max_distance_km = max_distance_km;
    if (need_roommate !== undefined) prefUpdates.need_roommate = Boolean(need_roommate);
    if (preferred_roommate_gender !== undefined) prefUpdates.preferred_roommate_gender = preferred_roommate_gender;
    if (sleep_schedule !== undefined) prefUpdates.sleep_schedule = sleep_schedule;
    if (smoking !== undefined) prefUpdates.smoking = Boolean(smoking);
    if (pets !== undefined) prefUpdates.pets = Boolean(pets);
    if (Array.isArray(habits)) {
      prefUpdates.habits = Array.from(new Set(
        habits.map((h) => String(h || '').trim()).filter(Boolean)
      )).slice(0, 15);
    }

    const [preference] = await StudentPreference.findOrCreate({
      where: { user_id: studentId },
      defaults: { user_id: studentId, ...prefUpdates },
      transaction,
    });

    if (Object.keys(prefUpdates).length > 0) {
      await preference.update(prefUpdates, { transaction });
    }

    await transaction.commit();
    invalidateUserRecommendationCache(studentId);

    const studentProfile = await StudentUser.findOne({
      where: { user_id: studentId },
      include: [{ model: University, as: 'university', required: false }],
    });

    return res.json({
      success: true,
      message: 'Cập nhật nhu cầu tìm phòng thành công',
      data: {
        university_id: studentProfile ? studentProfile.university_id : null,
        university: studentProfile ? studentProfile.university || null : null,
        budget_min: preference.budget_min !== null ? Number(preference.budget_min) : null,
        budget_max: preference.budget_max !== null ? Number(preference.budget_max) : null,
        preferred_districts: preference.preferred_districts || [],
        preferred_room_types: preference.preferred_room_types || [],
        desired_amenities: preference.desired_amenities || [],
        max_distance_km: Number(preference.max_distance_km),
        need_roommate: Boolean(preference.need_roommate),
        preferred_roommate_gender: preference.preferred_roommate_gender,
        sleep_schedule: preference.sleep_schedule,
        smoking: Boolean(preference.smoking),
        pets: Boolean(preference.pets),
        habits: Array.isArray(preference.habits) ? preference.habits : [],
      },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error('❌ [updatePreferences Error]:', error);
    next(error);
  }
};

/**
 * PUT /api/student/profile
 * Cập nhật hồ sơ sinh viên
 */
const updateStudentProfile = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const studentId = req.user.id;
    const { full_name, phone_number, avatar_url, student_code, academic_year, university_id } = req.body || {};

    const student = await User.findOne({
      where: { id: studentId, role: 'STUDENT' },
      transaction,
    });
    if (!student) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản sinh viên' });
    }

    if (full_name !== undefined) student.full_name = String(full_name).trim();
    if (phone_number !== undefined) student.phone_number = phone_number ? String(phone_number).trim() : null;
    if (avatar_url !== undefined) student.avatar_url = avatar_url ? String(avatar_url).trim() : null;
    await student.save({ transaction });

    let profile = await StudentUser.findOne({ where: { user_id: studentId }, transaction });
    if (student_code !== undefined || academic_year !== undefined || university_id !== undefined) {
      if (!profile) {
        profile = await StudentUser.create({ user_id: studentId }, { transaction });
      }
      if (student_code !== undefined) profile.student_code = student_code ? String(student_code).trim() : null;
      if (academic_year !== undefined) profile.academic_year = academic_year ? String(academic_year).trim() : null;
      if (university_id !== undefined) profile.university_id = university_id || null;
      await profile.save({ transaction });
    }

    await transaction.commit();

    return res.json({
      success: true,
      message: 'Cập nhật hồ sơ thành công',
      data: {
        ...student.toJSON(),
        student_code: profile ? profile.student_code : null,
        academic_year: profile ? profile.academic_year : null,
        university_id: profile ? profile.university_id : null,
        is_edu_verified: profile ? Boolean(profile.is_edu_verified) : false,
      },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ success: false, message: 'Số điện thoại đã được sử dụng' });
    }
    console.error('❌ [updateStudentProfile Error]:', error);
    next(error);
  }
};

const normalizeStudentCode = (raw) => {
  if (!raw) return null;
  const compact = String(raw).replace(/\s+/g, '').trim();
  if (!compact) return null;

  const prefixMatch = compact.match(/^(SE|SS|SA|HE|HS|HA|DE|DS|QE|CE|CS|SV|B|K)([0-9OIlSB]{5,12})$/i);
  if (prefixMatch) {
    const fixedDigits = prefixMatch[2]
      .replace(/[Oo]/g, '0')
      .replace(/[Il]/g, '1')
      .replace(/[Ss]/g, '5')
      .replace(/B/g, '8');
    return `${prefixMatch[1].toUpperCase()}${fixedDigits}`;
  }

  if (/^[0-9OIlSB]{6,15}$/.test(compact)) {
    const fixedDigits = compact
      .replace(/[Oo]/g, '0')
      .replace(/[Il]/g, '1')
      .replace(/[Ss]/g, '5')
      .replace(/B/g, '8');
    return /^\d{6,15}$/.test(fixedDigits) ? fixedDigits : null;
  }

  return /^[A-Z0-9]{5,15}$/i.test(compact) && /\d{4,}/.test(compact) ? compact.toUpperCase() : null;
};

const shouldUpdateStudentName = (currentName, ocrName) => {
  const cleanOcr = ocrName ? String(ocrName).trim() : '';
  if (cleanOcr.length < 3) return false;
  const cleanCurrent = currentName ? String(currentName).trim() : '';
  if (!cleanCurrent) return true;
  // Giữ nguyên tên hiện tại nếu khớp không dấu (tránh OCR làm mất dấu tiếng Việt)
  return normalizeViText(cleanCurrent) !== normalizeViText(cleanOcr);
};

const extractMemberUniversity = (cleanText) => {
  const matches = cleanText.match(
    /(?:Trường\s*ĐH|Truong\s*DH|Trường\s*Đại\s*học|Truong\s*Dai\s*hoc|Đại\s*học|Dai\s*hoc|University|Học\s*viện|Hoc\s*vien|Cao\s*đẳng|Cao\s*dang)[^\n]{2,65}/gi
  ) || [];
  if (matches.length === 0) return null;
  const cleaned = matches.map((m) => m.trim());
  // Ưu tiên trường thành viên thay vì ĐH chủ quản ("Đại học Quốc gia ...")
  const member = cleaned.find((m) => !/^(?:trường\s*)?(?:đại\s*học|dai\s*hoc)\s*(?:quốc\s*gia|quoc\s*gia)/i.test(m));
  return member || cleaned[0];
};

const stripUniNoise = (name) =>
  normalizeViText(name)
    .replace(/^(?:truong\s+)?(?:dai\s*hoc|dh|hoc\s*vien|cao\s*dang)\s+/g, '')
    .replace(/\b(?:thanh\s*pho\s*ho\s*chi\s*minh|tp\s*ho\s*chi\s*minh|tp\s*hcm|tphcm|hcm|ha\s*noi)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const matchUniversityId = async (parsedUniversity) => {
  if (!parsedUniversity || !University || typeof University.findAll !== 'function') return null;
  const universities = await University.findAll({ attributes: ['id', 'short_name', 'name'] });
  if (!Array.isArray(universities) || universities.length === 0) return null;

  const normParsed = normalizeViText(parsedUniversity);
  const coreParsed = stripUniNoise(parsedUniversity);

  for (const uni of universities) {
    const shortNorm = normalizeViText(uni.short_name);
    if (shortNorm && shortNorm.length >= 2 && new RegExp(`(?:^|\\s)${shortNorm}(?:$|\\s)`).test(normParsed)) {
      return Number(uni.id);
    }
    const coreUni = stripUniNoise(uni.name);
    if (coreParsed.length >= 4 && coreUni.length >= 4 && (coreParsed.includes(coreUni) || coreUni.includes(coreParsed))) {
      return Number(uni.id);
    }
  }
  return null;
};

const parseStudentCardText = (rawText) => {
  const clean = (rawText || '').replace(/\r/g, '');
  const hasStudentCardContext = /(?:thẻ\s*sinh\s*viên|the\s*sinh\s*vien|student\s*(?:id|card)|đại\s*học|dai\s*hoc|trường\s*đh|truong\s*dh|học\s*viện|hoc\s*vien|cao\s*đẳng|cao\s*dang|university|college|mssv|msv|mã\s*(?:số\s*)?(?:sv|sinh\s*viên))/i.test(clean);

  const labeledCodeMatch = clean.match(
    /(?:MSSV|MSV|Mã\s*(?:số\s*)?(?:SV|sinh\s*viên)|Ma\s*(?:so\s*)?(?:SV|sinh\s*vien)|Student\s*ID)[^\S\n]*[:.#-]*\s*([A-Z0-9l][A-Z0-9l \t]{4,16})/i
  );

  let studentCode = labeledCodeMatch ? normalizeStudentCode(labeledCodeMatch[1]) : null;
  if (!studentCode && hasStudentCardContext) {
    const candidates = clean.match(/\b((?:SE|SS|SA|HE|HS|HA|DE|DS|QE|CE|CS|SV|B|K)\d{5,10}|\d{7,10})\b/gi) || [];
    studentCode = candidates.find((c) => !/^0[35789]\d{8}$/.test(c)) || null;
  }

  const nameMatch = clean.match(
    /(?:Họ\s*và\s*tên|Họ\s*tên|Ho\s*va\s*ten|Ho\s*ten|Full\s*name|Student\s*name)(?:\s*\/\s*Full\s*name)?[^\S\n]*[:.\-]*[^\S\n]*(?:\n[^\S\n]*)?([^\n]{3,50})/i
  );
  const rawName = nameMatch ? nameMatch[1].replace(/^[,\s:.-]+|[,\s:.-]+$/g, '').trim() : null;
  let fullName = rawName && !/^\/?\s*Full\s*name$/i.test(rawName) && !/\d{4,}/.test(rawName) ? rawName : null;

  if (!fullName && hasStudentCardContext) {
    const NON_NAME_RE = /(?:ĐẠI\s*HỌC|DAI\s*HOC|TRƯỜNG|TRUONG|HỌC\s*VIỆN|HOC\s*VIEN|CAO\s*ĐẲNG|CAO\s*DANG|UNIVERSITY|COLLEGE|SINH\s*VIÊN|SINH\s*VIEN|STUDENT|CỘNG\s*HÒA|VIỆT\s*NAM|QUỐC\s*GIA|QUOC\s*GIA|CÔNG\s*NGHỆ|CONG\s*NGHE|THÔNG\s*TIN|THONG\s*TIN|HỒ\s*CHÍ\s*MINH|HO\s*CHI\s*MINH|HÀ\s*NỘI|HA\s*NOI|KHOA|NGÀNH|NGANH|LỚP|LOP|CHÍNH\s*QUY|ĐÀO\s*TẠO|NIÊN\s*KHÓA|NGÀY\s*SINH|NGAY\s*SINH|MSSV|MSV|CARD|BANK|BIDV|VIETCOMBANK|VIETINBANK|AGRIBANK|OCB)/iu;
    // Khớp tên 2–6 từ: IN HOA ("NGUYỄN VĂN A") hoặc Title Case ("Nguyễn Văn A")
    const NAME_LINE_RE = /^(?:\p{Lu}\p{Ll}*|\p{Lu}+)(?:\s+(?:\p{Lu}\p{Ll}*|\p{Lu}+)){1,5}$/u;

    const afterCardHeader = clean.match(/(?:THẺ\s*SINH\s*VIÊN|THE\s*SINH\s*VIEN|STUDENT\s*(?:ID|CARD))[^\n]*\n([\s\S]{0,350})/i);
    const slices = afterCardHeader ? [afterCardHeader[1], clean] : [clean];
    for (const slice of slices) {
      const searchLines = slice.split('\n').map((l) => l.trim()).filter(Boolean);
      const candidateName = searchLines.find((line) =>
        line.length >= 4 &&
        line.length <= 45 &&
        NAME_LINE_RE.test(line) &&
        !NON_NAME_RE.test(line)
      );
      if (candidateName) {
        fullName = candidateName;
        break;
      }
    }
  }

  const university = extractMemberUniversity(clean);
  const yearMatch = clean.match(/\b(?:Khóa|Khoa|Niên\s*khóa|Nien\s*khoa|Course)[^\S\n]*[:.\s]+(?=[0-9A-Za-z \t-]*\d)([0-9A-Za-z \t-]{2,15})/i)
    || clean.match(/\b(20\d{2}[ \t]*-[ \t]*20\d{2})\b/);

  return {
    student_code: studentCode,
    full_name: fullName,
    university,
    academic_year: yearMatch ? yearMatch[1].trim() : null,
  };
};

/**
 * POST /api/student/ekyc
 * Xác thực thẻ sinh viên qua OCR backend và lưu is_edu_verified = true
 */
const verifyStudentEkyc = async (req, res, next) => {
  try {
    const studentId = req.user.id;
    const files = req.files || {};
    const cardFile = (files.card && files.card[0])
      || (files.frontImage && files.frontImage[0])
      || (files.image && files.image[0])
      || req.file;

    if (!cardFile || !cardFile.buffer) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng chụp hoặc tải lên ảnh thẻ sinh viên',
      });
    }

    const rawText = await extractTextFromBuffer(cardFile.buffer);
    const parsed = parseStudentCardText(rawText);
    const body = req.body || {};

    if (!parsed.student_code) {
      return res.status(422).json({
        success: false,
        message: 'Không thể nhận diện mã số sinh viên từ ảnh thẻ. Vui lòng chụp lại ảnh rõ nét hơn.',
      });
    }

    const studentCode = parsed.student_code;
    const matchedUniversityId = await matchUniversityId(parsed.university).catch(() => null);

    let profile = await StudentUser.findOne({ where: { user_id: studentId } });
    if (!profile) {
      profile = await StudentUser.create({
        user_id: studentId,
        student_code: studentCode,
        academic_year: parsed.academic_year || (body.academic_year ? String(body.academic_year).trim() : null),
        university_id: matchedUniversityId,
        is_edu_verified: true,
      });
    } else {
      if (studentCode) profile.student_code = studentCode;
      if (parsed.academic_year) profile.academic_year = parsed.academic_year;
      if (matchedUniversityId) profile.university_id = matchedUniversityId;
      profile.is_edu_verified = true;
      await profile.save();
    }

    if (shouldUpdateStudentName(req.user.full_name, parsed.full_name)) {
      const updatedName = parsed.full_name.trim();
      await User.update({ full_name: updatedName }, { where: { id: studentId } });
      req.user.full_name = updatedName;
    }

    return res.json({
      success: true,
      message: 'Xác thực thẻ sinh viên thành công',
      data: {
        student_code: profile.student_code,
        full_name: req.user.full_name || parsed.full_name,
        university: parsed.university,
        university_id: profile.university_id || null,
        academic_year: profile.academic_year,
        is_edu_verified: true,
      },
    });
  } catch (error) {
    console.error('❌ [verifyStudentEkyc Error]:', error);
    next(error);
  }
};

module.exports = {
  getSavedRooms,
  saveRoom,
  removeSavedRoom,
  checkIsSaved,
  getPreferences,
  updatePreferences,
  updateStudentProfile,
  verifyStudentEkyc,
  parseStudentCardText,
  normalizeStudentCode,
  shouldUpdateStudentName,
  matchUniversityId,
};
