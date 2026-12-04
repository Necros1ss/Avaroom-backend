const test = require('node:test');
const assert = require('node:assert/strict');

const { sequelize } = require('../src/config/database');
const User = require('../src/models/User');
const RefreshToken = require('../src/models/RefreshToken');
const PasswordResetOtp = require('../src/models/PasswordResetOTP');
const { verifyOtp } = require('../src/controllers/auth.controller');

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
