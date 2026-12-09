const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const { sequelize } = require('../src/config/database');
const { Room, Appointment, Notification, Review, StudentUser, Report } = require('../src/models');
const { createAppointment, rescheduleAppointment, parseAndValidateSlot } = require('../src/controllers/appointment.controller');
const { uploadRoomImages, formatRoomForApp } = require('../src/controllers/room.controller');
const env = require('../src/config/env');
const fs = require('node:fs');
const path = require('node:path');
const { rejectAppointment, completeAppointment } = require('../src/controllers/landlord.controller');
const { verifyStudentEkyc } = require('../src/controllers/student.controller');
const { markAsRead } = require('../src/controllers/notification.controller');
const { createStudentReview, replyToReview } = require('../src/controllers/review.controller');
const { createReport } = require('../src/controllers/report.controller');
const upload = require('../src/middleware/upload.middleware');

const createMockRes = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.body = payload;
    return this;
  },
});

const futureDateStr = (days = 3) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

test('createAppointment: commits and dispatches notification with appointment.id', async () => {
  const orig = {
    tx: sequelize.transaction,
    roomFindByPk: Room.findByPk,
    apptFindOne: Appointment.findOne,
    apptCreate: Appointment.create,
    notifCreate: Notification.create,
  };

  let committed = 0;
  let rolledBack = 0;
  let capturedNotif = null;

  try {
    sequelize.transaction = async () => ({
      LOCK: { UPDATE: 'UPDATE' },
      finished: false,
      commit: async function () { this.finished = true; committed += 1; },
      rollback: async function () { this.finished = true; rolledBack += 1; },
    });
    Room.findByPk = async () => ({ id: 10, landlord_id: 22, title: 'Phong Test', room_status: 'AVAILABLE' });
    Appointment.findOne = async () => null;
    Appointment.create = async (data) => ({ id: 777, ...data });
    Notification.create = async (payload) => {
      capturedNotif = payload;
      return { id: 1, ...payload };
    };

    const req = {
      user: { id: 11 },
      body: { room_id: 10, appointment_date: futureDateStr(), start_time: '09:00', end_time: '10:00' },
    };
    const res = createMockRes();
    await createAppointment(req, res, (err) => { throw err; });
    await new Promise((r) => setImmediate(r));

    assert.equal(res.statusCode, 201);
    assert.equal(committed, 1);
    assert.equal(rolledBack, 0);
    assert.equal(capturedNotif?.user_id, 22);
    assert.equal(capturedNotif?.reference_id, 777);
  } finally {
    sequelize.transaction = orig.tx;
    Room.findByPk = orig.roomFindByPk;
    Appointment.findOne = orig.apptFindOne;
    Appointment.create = orig.apptCreate;
    Notification.create = orig.notifCreate;
  }
});

test('rescheduleAppointment: rejects past date (400) and overlapping slot (409)', async () => {
  const orig = {
    tx: sequelize.transaction,
    apptFindOne: Appointment.findOne,
    roomFindByPk: Room.findByPk,
  };

  try {
    // Past date
    const reqPast = {
      user: { id: 11 },
      params: { id: '5' },
      body: { appointment_date: '2020-01-01', start_time: '09:00', end_time: '10:00' },
    };
    const resPast = createMockRes();
    await rescheduleAppointment(reqPast, resPast, (err) => { throw err; });
    assert.equal(resPast.statusCode, 400);

    // Overlap
    let rolledBack = 0;
    sequelize.transaction = async () => ({
      LOCK: { UPDATE: 'UPDATE' },
      finished: false,
      commit: async function () { this.finished = true; },
      rollback: async function () { this.finished = true; rolledBack += 1; },
    });
    let findCalls = 0;
    Appointment.findOne = async () => {
      findCalls += 1;
      if (findCalls === 1) return { id: 5, room_id: 10, student_id: 11, status: 'PENDING' };
      return { id: 6, start_time: '14:00:00', end_time: '15:00:00' };
    };
    Room.findByPk = async () => ({ id: 10 });

    const reqOverlap = {
      user: { id: 11 },
      params: { id: '5' },
      body: { appointment_date: futureDateStr(), start_time: '14:30', end_time: '15:30' },
    };
    const resOverlap = createMockRes();
    await rescheduleAppointment(reqOverlap, resOverlap, (err) => { throw err; });
    assert.equal(resOverlap.statusCode, 409);
    assert.equal(rolledBack, 1);
  } finally {
    sequelize.transaction = orig.tx;
    Appointment.findOne = orig.apptFindOne;
    Room.findByPk = orig.roomFindByPk;
  }
});

test('rejectAppointment: sends rejection notification to student', async () => {
  const orig = {
    apptFindOne: Appointment.findOne,
    notifCreate: Notification.create,
  };

  let capturedNotif = null;
  try {
    Appointment.findOne = async () => ({
      id: 88,
      student_id: 15,
      landlord_id: 22,
      appointment_date: futureDateStr(),
      start_time: '10:00:00',
      status: 'PENDING',
      async save() {},
    });
    Notification.create = async (payload) => {
      capturedNotif = payload;
      return { id: 2, ...payload };
    };

    const req = { user: { id: 22 }, params: { id: '88' }, body: { rejection_reason: 'Phong da coc' } };
    const res = createMockRes();
    await rejectAppointment(req, res, (err) => { throw err; });
    await new Promise((r) => setImmediate(r));

    assert.equal(res.statusCode, 200);
    assert.equal(capturedNotif?.user_id, 15);
    assert.equal(capturedNotif?.reference_id, 88);
    assert.match(capturedNotif?.content || '', /Phong da coc/);
  } finally {
    Appointment.findOne = orig.apptFindOne;
    Notification.create = orig.notifCreate;
  }
});

test('verifyStudentEkyc: rejects 422 when OCR finds no student_code despite body.student_code', async () => {
  const origFetch = global.fetch;
  const origFindOne = StudentUser.findOne;
  let dbTouched = false;

  try {
    global.fetch = async () => ({
      ok: true,
      json: async () => ({ ParsedResults: [{ ParsedText: 'Random card text without ID' }] }),
    });
    StudentUser.findOne = async () => {
      dbTouched = true;
      return null;
    };

    const req = {
      user: { id: 9, full_name: 'Student' },
      files: { card: [{ buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]) }] },
      body: { student_code: 'FAKE999999' },
    };
    const res = createMockRes();
    await verifyStudentEkyc(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 422);
    assert.equal(dbTouched, false);
  } finally {
    global.fetch = origFetch;
    StudentUser.findOne = origFindOne;
  }
});

test('markAsRead & replyToReview: reject non-integer id with 400', async () => {
  const notifRes = createMockRes();
  await markAsRead({ userId: 1, user: { id: 1 }, params: { id: 'abc' } }, notifRes, (err) => { throw err; });
  assert.equal(notifRes.statusCode, 400);

  const reviewRes = createMockRes();
  await replyToReview({ user: { id: 1 }, params: { id: 'abc' }, body: { reply: 'Thanks' } }, reviewRes, (err) => { throw err; });
  assert.equal(reviewRes.statusCode, 400);
});

test('upload middleware: rejects image/svg+xml MIME type', async () => {
  const boundary = '----TestBoundary123';
  const payload = [
    `--${boundary}`,
    'Content-Disposition: form-data; name="card"; filename="xss.svg"',
    'Content-Type: image/svg+xml',
    '',
    '<svg><script>alert(1)</script></svg>',
    `--${boundary}--`,
    '',
  ].join('\r\n');

  const req = Readable.from([Buffer.from(payload)]);
  req.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': String(Buffer.byteLength(payload)),
  };

  const err = await new Promise((resolve) => {
    upload.single('card')(req, {}, (e) => resolve(e || null));
  });
  assert.ok(err instanceof Error);
  assert.equal(err.statusCode, 400);
  assert.match(err.message, /jpg, jpeg, png, webp/);
});

test('parseAndValidateSlot: uses Asia/Ho_Chi_Minh timezone and rejects past time today', () => {
  // 2026-12-07T01:00:00Z == 2026-12-07 08:00:00 VN (UTC+7)
  const fakeNow = new Date('2026-12-07T01:00:00.000Z');
  const pastSameDay = parseAndValidateSlot('2026-12-07', '07:30', '08:30', fakeNow);
  assert.match(pastSameDay.error || '', /đã qua/);

  const validSameDay = parseAndValidateSlot('2026-12-07', '09:00', '10:00', fakeNow);
  assert.equal(validSameDay.error, undefined);
  assert.equal(validSameDay.reqStartTime, '09:00:00');
});

test('uploadRoomImages returns relative /uploads/rooms paths and formatRoomForApp prefixes PUBLIC_BASE_URL', async () => {
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const req = { files: [{ buffer: pngHeader }] };
  const res = createMockRes();
  await uploadRoomImages(req, res, (err) => { throw err; });

  assert.equal(res.statusCode, 201);
  const url = res.body?.data?.urls?.[0];
  assert.match(url || '', /^\/uploads\/rooms\/.*\.png$/);

  const origBase = env.PUBLIC_BASE_URL;
  try {
    env.PUBLIC_BASE_URL = 'https://api.avaroom.vn';
    const formatted = formatRoomForApp({
      id: 1,
      landlord_id: 2,
      title: 'Test',
      price: 2000000,
      district: 'Hai Ba Trung',
      street_address: '10 Ta Quang Buu',
      images: [{ image_url: url, is_cover: true }],
    });
    assert.equal(formatted.thumbnail_url, `https://api.avaroom.vn${url}`);
  } finally {
    env.PUBLIC_BASE_URL = origBase;
    if (url) {
      const uploadedPath = path.join(__dirname, '..', 'uploads', 'rooms', path.basename(url));
      await fs.promises.unlink(uploadedPath).catch(() => {});
    }
  }
});

test('createReport: validates reason/target and creates report on valid room', async () => {
  const orig = {
    roomFindByPk: Room.findByPk,
    reportCreate: Report.create,
  };

  try {
    const missingTarget = createMockRes();
    await createReport({ userId: 10, body: { reason: 'FAKE_POST', description: 'Phong ao khong co that' } }, missingTarget, (e) => { throw e; });
    assert.equal(missingTarget.statusCode, 400);

    const badReason = createMockRes();
    await createReport({ userId: 10, body: { reported_room_id: 5, reason: 'INVALID', description: 'Mo ta dai hon 5 ky tu' } }, badReason, (e) => { throw e; });
    assert.equal(badReason.statusCode, 400);

    Room.findByPk = async () => ({ id: 5, landlord_id: 22 });
    let capturedPayload = null;
    Report.create = async (payload) => {
      capturedPayload = payload;
      return { id: 90, status: 'PENDING', reason: payload.reason, created_at: new Date('2026-12-07T00:00:00Z') };
    };

    const okRes = createMockRes();
    await createReport({
      userId: 10,
      body: { reported_room_id: 5, reason: 'SCAM_DEPOSIT', description: 'Yeu cau chuyen coc truoc khi xem' },
    }, okRes, (e) => { throw e; });

    assert.equal(okRes.statusCode, 201);
    assert.equal(capturedPayload.reporter_id, 10);
    assert.equal(capturedPayload.reported_room_id, 5);
    assert.equal(capturedPayload.reported_user_id, 22);
    assert.equal(okRes.body.data.id, 90);
  } finally {
    Room.findByPk = orig.roomFindByPk;
    Report.create = orig.reportCreate;
  }
});

test('migrations: 000_init_base_schema.sql and 002_add_otp_failed_attempts.sql define password_reset_otps idempotently', () => {
  const baseSql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '000_init_base_schema.sql'), 'utf8');
  const otpSql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '002_add_otp_failed_attempts.sql'), 'utf8');
  assert.match(baseSql, /CREATE TABLE IF NOT EXISTS users/i);
  assert.match(baseSql, /CREATE TABLE IF NOT EXISTS password_reset_otps/i);
  assert.match(otpSql, /CREATE TABLE IF NOT EXISTS password_reset_otps/i);
});

test('completeAppointment: rejects non-CONFIRMED (400) and marks CONFIRMED -> COMPLETED with student notification', async () => {
  const orig = {
    apptFindOne: Appointment.findOne,
    notifCreate: Notification.create,
  };
  let capturedNotif = null;
  try {
    // PENDING cannot be completed
    Appointment.findOne = async () => ({ id: 90, status: 'PENDING', async save() {} });
    const pendingRes = createMockRes();
    await completeAppointment({ user: { id: 22 }, params: { id: '90' } }, pendingRes, (e) => { throw e; });
    assert.equal(pendingRes.statusCode, 400);

    // CONFIRMED -> COMPLETED
    const appt = {
      id: 91,
      student_id: 15,
      landlord_id: 22,
      appointment_date: futureDateStr(),
      start_time: '09:00:00',
      status: 'CONFIRMED',
      async save() {},
    };
    Appointment.findOne = async () => appt;
    Notification.create = async (payload) => {
      capturedNotif = payload;
      return { id: 3, ...payload };
    };

    const okRes = createMockRes();
    await completeAppointment({ user: { id: 22 }, params: { id: '91' } }, okRes, (e) => { throw e; });
    await new Promise((r) => setImmediate(r));

    assert.equal(okRes.statusCode, 200);
    assert.equal(appt.status, 'COMPLETED');
    assert.equal(okRes.body.data.status, 'COMPLETED');
    assert.equal(capturedNotif?.user_id, 15);
    assert.equal(capturedNotif?.reference_id, 91);
  } finally {
    Appointment.findOne = orig.apptFindOne;
    Notification.create = orig.notifCreate;
  }
});

test('createStudentReview: blocks unverified students (403) and allows students with CONFIRMED/COMPLETED appointment', async () => {
  const orig = {
    roomFindByPk: Room.findByPk,
    apptFindOne: Appointment.findOne,
    reviewFindOne: Review.findOne,
    reviewCreate: Review.create,
    reviewFindByPk: Review.findByPk,
    notifCreate: Notification.create,
  };

  try {
    Room.findByPk = async () => ({ id: 10, landlord_id: 22, title: 'Phong A' });

    // No eligible appointment -> 403
    Appointment.findOne = async () => null;
    const blockedRes = createMockRes();
    await createStudentReview(
      { user: { id: 11 }, body: { room_id: 10, rating: 5, comment: 'Tot' } },
      blockedRes,
      (e) => { throw e; }
    );
    assert.equal(blockedRes.statusCode, 403);
    assert.match(blockedRes.body.message, /xác nhận xem phòng/);

    // Has CONFIRMED/COMPLETED appointment -> 201
    Appointment.findOne = async () => ({ id: 55 });
    Review.findOne = async () => null;
    Review.create = async (data) => ({ id: 300, ...data });
    Review.findByPk = async () => ({
      id: 300,
      room_id: 10,
      rating: 5,
      comment: 'Phong sach se',
      student: { id: 11, full_name: 'SV A', avatar_url: null },
      room: { id: 10, title: 'Phong A' },
    });
    Notification.create = async () => ({ id: 4 });

    const okRes = createMockRes();
    await createStudentReview(
      { user: { id: 11 }, body: { room_id: 10, rating: 5, comment: 'Phong sach se' } },
      okRes,
      (e) => { throw e; }
    );
    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.body.data.id, 300);
  } finally {
    Room.findByPk = orig.roomFindByPk;
    Appointment.findOne = orig.apptFindOne;
    Review.findOne = orig.reviewFindOne;
    Review.create = orig.reviewCreate;
    Review.findByPk = orig.reviewFindByPk;
    Notification.create = orig.notifCreate;
  }
});

test('getMyRooms & getRoomReviews: apply bounded limit and offset pagination', async () => {
  const { getMyRooms } = require('../src/controllers/room.controller');
  const { getRoomReviews } = require('../src/controllers/review.controller');
  const origRoomFindAll = Room.findAll;
  const origReviewFindAll = Review.findAll;
  const captured = {};

  try {
    Room.findAll = async (opts) => {
      captured.roomQuery = { limit: opts.limit, offset: opts.offset };
      return [];
    };
    Review.findAll = async (opts) => {
      captured.reviewQuery = { limit: opts.limit, offset: opts.offset };
      return [];
    };

    const resRooms = createMockRes();
    await getMyRooms({ user: { id: 5 }, query: { page: '2', limit: '200' } }, resRooms, (e) => { throw e; });
    assert.equal(resRooms.statusCode, 200);
    assert.deepEqual(captured.roomQuery, { limit: 100, offset: 100 });

    const resReviews = createMockRes();
    await getRoomReviews({ params: { id: '10' }, query: {} }, resReviews, (e) => { throw e; });
    assert.equal(resReviews.statusCode, 200);
    assert.deepEqual(captured.reviewQuery, { limit: 50, offset: 0 });
  } finally {
    Room.findAll = origRoomFindAll;
    Review.findAll = origReviewFindAll;
  }
});
