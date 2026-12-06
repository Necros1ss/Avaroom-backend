const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const { sequelize } = require('../src/config/database');
const { Room, Appointment, Notification, Review, StudentUser } = require('../src/models');
const { createAppointment, rescheduleAppointment } = require('../src/controllers/appointment.controller');
const { rejectAppointment } = require('../src/controllers/landlord.controller');
const { verifyStudentEkyc } = require('../src/controllers/student.controller');
const { markAsRead } = require('../src/controllers/notification.controller');
const { replyToReview } = require('../src/controllers/review.controller');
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
      files: { card: [{ buffer: Buffer.from([1, 2, 3]) }] },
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
