const test = require('node:test');
const assert = require('node:assert/strict');

const { sequelize } = require('../src/config/database');
const User = require('../src/models/User');
const RefreshToken = require('../src/models/RefreshToken');
const PasswordResetOtp = require('../src/models/PasswordResetOTP');
const DeviceToken = require('../src/models/DeviceToken');
const Room = require('../src/models/Room');
const { verifyOtp, login, deleteAccount } = require('../src/controllers/auth.controller');

const createMockRes = () => {
  const res = {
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
  };
  return res;
};

test('verifyOtp: locks OTP row in transaction and invalidates after 5 failed attempts', async () => {
  const orig = {
    tx: sequelize.transaction,
    otpFindOne: PasswordResetOtp.findOne,
  };

  let usedLock = null;
  let committed = 0;
  const otpRow = {
    email: 'sv@test.vn',
    otp_code: '123456',
    expires_at: new Date(Date.now() + 60_000),
    is_used: false,
    failed_attempts: 4,
    async update(patch) {
      Object.assign(this, patch);
    },
  };

  try {
    sequelize.transaction = async () => ({
      LOCK: { UPDATE: 'UPDATE' },
      commit: async () => { committed += 1; },
      rollback: async () => {},
    });
    PasswordResetOtp.findOne = async (opts) => {
      usedLock = opts.lock;
      return otpRow;
    };

    const req = { body: { email: 'sv@test.vn', otp: '000000' }, headers: {} };
    const res = createMockRes();
    await verifyOtp(req, res, (err) => { throw err; });

    assert.equal(usedLock, 'UPDATE');
    assert.equal(committed, 1);
    assert.equal(res.statusCode, 429);
    assert.equal(otpRow.failed_attempts, 5);
    assert.equal(otpRow.is_used, true);
  } finally {
    sequelize.transaction = orig.tx;
    PasswordResetOtp.findOne = orig.otpFindOne;
  }
});

test('verifyOtp: activates INACTIVE student, marks OTP used, and issues tokens inside transaction', async () => {
  const orig = {
    tx: sequelize.transaction,
    otpFindOne: PasswordResetOtp.findOne,
    userFindOne: User.findOne,
    rtCreate: RefreshToken.create,
  };

  let committed = 0;
  const otpRow = {
    email: 'new@test.vn',
    otp_code: '654321',
    expires_at: new Date(Date.now() + 60_000),
    is_used: false,
    failed_attempts: 0,
    async update(patch) { Object.assign(this, patch); },
  };
  const userRow = {
    id: '7',
    email: 'new@test.vn',
    full_name: 'Sinh Vien Moi',
    role: 'STUDENT',
    status: 'INACTIVE',
    saved: false,
    async save() { this.saved = true; },
    generateAccessToken() { return 'mock-access-token'; },
  };

  try {
    sequelize.transaction = async () => ({
      LOCK: { UPDATE: 'UPDATE' },
      commit: async () => { committed += 1; },
      rollback: async () => {},
    });
    PasswordResetOtp.findOne = async () => otpRow;
    User.findOne = async () => userRow;
    RefreshToken.create = async () => ({});

    const req = { body: { email: 'new@test.vn', otp: '654321' }, headers: { 'user-agent': 'Test' } };
    const res = createMockRes();
    await verifyOtp(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.equal(committed, 1);
    assert.equal(userRow.status, 'ACTIVE');
    assert.equal(userRow.saved, true);
    assert.equal(otpRow.is_used, true);
    assert.equal(res.body.data.reset_token, null);
    assert.equal(res.body.data.tokens.access_token, 'mock-access-token');
  } finally {
    sequelize.transaction = orig.tx;
    PasswordResetOtp.findOne = orig.otpFindOne;
    User.findOne = orig.userFindOne;
    RefreshToken.create = orig.rtCreate;
  }
});

test('login: allows INACTIVE landlord with verified OTP (returns requires_ekyc: true) and rejects unverified INACTIVE', async () => {
  const orig = {
    userFindOne: User.findOne,
    rtFindOne: RefreshToken.findOne,
    rtCreate: RefreshToken.create,
  };

  try {
    const baseUser = {
      id: 42,
      email: 'landlord@test.vn',
      role: 'LANDLORD',
      status: 'INACTIVE',
      async comparePassword(pw) { return pw === 'secret123'; },
      generateAccessToken() { return 'jwt-ekyc'; },
      toJSON() { return { id: this.id, email: this.email, role: this.role, status: this.status }; },
    };

    User.findOne = async () => baseUser;
    RefreshToken.create = async () => ({});

    // Case 1: OTP not verified yet (no RefreshToken record) -> 403
    RefreshToken.findOne = async () => null;
    const resUnverified = createMockRes();
    await login({ body: { email: 'landlord@test.vn', password: 'secret123' }, headers: {} }, resUnverified, (err) => { throw err; });
    assert.equal(resUnverified.statusCode, 403);

    // Case 2: OTP verified (RefreshToken exists) -> 200 with requires_ekyc: true
    RefreshToken.findOne = async () => ({ id: 1 });
    const resVerified = createMockRes();
    await login({ body: { email: 'landlord@test.vn', password: 'secret123' }, headers: { 'user-agent': 'Android' } }, resVerified, (err) => { throw err; });
    assert.equal(resVerified.statusCode, 200);
    assert.equal(resVerified.body.data.requires_ekyc, true);
    assert.equal(resVerified.body.data.tokens.access_token, 'jwt-ekyc');
  } finally {
    User.findOne = orig.userFindOne;
    RefreshToken.findOne = orig.rtFindOne;
    RefreshToken.create = orig.rtCreate;
  }
});

test('deleteAccount: anonymizes user, revokes refresh tokens, deletes device tokens, and hides landlord rooms', async () => {
  const orig = {
    tx: sequelize.transaction,
    userFindByPk: User.findByPk,
    rtUpdate: RefreshToken.update,
    dtDestroy: DeviceToken.destroy,
    roomUpdate: Room.update,
  };

  let committed = 0;
  let tokensRevoked = false;
  let deviceTokensDeleted = false;
  let roomsHidden = false;

  const userRow = {
    id: 55,
    email: 'owner@test.vn',
    phone_number: '0901234567',
    full_name: 'Chu Tro',
    avatar_url: 'https://cdn.example/a.jpg',
    role: 'LANDLORD',
    status: 'ACTIVE',
    async save() {},
  };

  try {
    sequelize.transaction = async () => ({
      finished: false,
      commit: async () => { committed += 1; this.finished = true; },
      rollback: async () => { this.finished = true; },
    });
    User.findByPk = async () => userRow;
    RefreshToken.update = async (patch) => {
      if (patch.is_revoked === true) tokensRevoked = true;
      return [1];
    };
    DeviceToken.destroy = async () => {
      deviceTokensDeleted = true;
      return 1;
    };
    Room.update = async (patch) => {
      if (patch.room_status === 'HIDDEN') roomsHidden = true;
      return [2];
    };

    const res = createMockRes();
    await deleteAccount({ userId: 55 }, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.equal(committed, 1);
    assert.equal(userRow.status, 'DELETED');
    assert.match(userRow.email, /^deleted_55_\d+@deleted\.avaroom\.local$/);
    assert.equal(userRow.phone_number, null);
    assert.equal(userRow.avatar_url, null);
    assert.equal(tokensRevoked, true);
    assert.equal(deviceTokensDeleted, true);
    assert.equal(roomsHidden, true);
  } finally {
    sequelize.transaction = orig.tx;
    User.findByPk = orig.userFindByPk;
    RefreshToken.update = orig.rtUpdate;
    DeviceToken.destroy = orig.dtDestroy;
    Room.update = orig.roomUpdate;
  }
});

test('logout: revokes RefreshToken and deletes DeviceToken (specific fcm_token or all user tokens)', async () => {
  const { logout } = require('../src/controllers/auth.controller');
  const origRtUpdate = RefreshToken.update;
  const origDtDestroy = DeviceToken.destroy;
  const destroyCalls = [];

  try {
    RefreshToken.update = async () => [1];
    DeviceToken.destroy = async (opts) => {
      destroyCalls.push(opts.where);
      return 1;
    };

    const res1 = createMockRes();
    await logout({ userId: 77, body: { refresh_token: 'rt1', fcm_token: 'fcm-abc' } }, res1, (e) => { throw e; });
    assert.equal(res1.statusCode, 200);
    assert.deepEqual(destroyCalls[0], { user_id: 77, fcm_token: 'fcm-abc' });

    const res2 = createMockRes();
    await logout({ userId: 77, body: {} }, res2, (e) => { throw e; });
    assert.equal(res2.statusCode, 200);
    assert.deepEqual(destroyCalls[1], { user_id: 77 });
  } finally {
    RefreshToken.update = origRtUpdate;
    DeviceToken.destroy = origDtDestroy;
  }
});
