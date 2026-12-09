const test = require('node:test');
const assert = require('node:assert/strict');
const { User } = require('../src/models');
const { getLandlordProfile } = require('../src/controllers/landlord.controller');

function createMockRes() {
  return {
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
}

test('getLandlordProfile: returns 200 with full CCCD fields when landlordProfile exists', async () => {
  const origFindOne = User.findOne;
  try {
    User.findOne = async () => ({
      id: 12,
      email: 'chutro@gmail.com',
      full_name: 'Nguyễn Văn A',
      phone_number: '0987654321',
      avatar_url: null,
      role: 'LANDLORD',
      status: 'ACTIVE',
      landlordProfile: {
        phone_number: '0987654321',
        contact_address: '123 Lý Thường Kiệt',
        identity_card_number: '001202001234',
        cccd_full_name: 'NGUYỄN VĂN A',
        date_of_birth: '15/08/1990',
        gender: 'Nam',
        place_of_origin: 'Nam Định',
        place_of_residence: 'Quận 1, TP.HCM',
        issue_date: '10/05/2021',
        issue_place: 'Cục Cảnh sát QLHC về TTXH',
      },
    });

    const res = createMockRes();
    let nextErr = null;
    await getLandlordProfile({ user: { id: 12 } }, res, (err) => { nextErr = err; });

    assert.equal(nextErr, null);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.landlordProfile.identity_card_number, '001202001234');
    assert.equal(res.body.data.landlordProfile.cccd_full_name, 'NGUYỄN VĂN A');
  } finally {
    User.findOne = origFindOne;
  }
});

test('getLandlordProfile: returns 200 safely when landlordProfile is null', async () => {
  const origFindOne = User.findOne;
  try {
    User.findOne = async () => ({
      id: 12,
      email: 'chutro@gmail.com',
      full_name: 'Chủ Trọ Demo',
      phone_number: '0987654321',
      avatar_url: null,
      role: 'LANDLORD',
      status: 'ACTIVE',
      landlordProfile: null,
    });

    const res = createMockRes();
    let nextErr = null;
    await getLandlordProfile({ user: { id: 12 } }, res, (err) => { nextErr = err; });

    assert.equal(nextErr, null);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.landlordProfile, null);
  } finally {
    User.findOne = origFindOne;
  }
});

test('rescheduleAppointment: allows LANDLORD to reschedule own appointment and sets CONFIRMED', async () => {
  const { Appointment, Room } = require('../src/models');
  const { sequelize } = require('../src/config/database');
  const { rescheduleAppointment } = require('../src/controllers/appointment.controller');

  const origTx = sequelize.transaction;
  const origFindOne = Appointment.findOne;
  const origFindRoom = Room.findByPk;
  let saved = false;
  let callCount = 0;

  try {
    sequelize.transaction = async () => ({
      LOCK: { UPDATE: 'UPDATE' },
      finished: false,
      commit: async () => {},
      rollback: async () => {},
    });
    const fakeAppt = {
      id: 99,
      room_id: 10,
      student_id: 5,
      landlord_id: 12,
      status: 'PENDING',
      appointment_date: '2026-12-20',
      start_time: '09:00:00',
      end_time: '10:00:00',
      save: async () => { saved = true; },
    };
    Appointment.findOne = async () => (++callCount === 1 ? fakeAppt : null);
    Room.findByPk = async () => ({ id: 10 });

    const res = createMockRes();
    await rescheduleAppointment(
      {
        user: { id: 12, role: 'LANDLORD' },
        params: { id: '99' },
        body: { appointment_date: '2026-12-25', start_time: '14:00', end_time: '15:00', landlord_note: 'Đổi sang chiều' },
      },
      res,
      (err) => { throw err; }
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(saved, true);
    assert.equal(fakeAppt.status, 'CONFIRMED');
    assert.equal(fakeAppt.appointment_date, '2026-12-25');
  } finally {
    sequelize.transaction = origTx;
    Appointment.findOne = origFindOne;
    Room.findByPk = origFindRoom;
  }
});
