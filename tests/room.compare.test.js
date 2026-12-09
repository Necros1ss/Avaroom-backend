const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, Review } = require('../src/models');
const { compareRooms } = require('../src/controllers/room.controller');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

test('compareRooms: rejects invalid or duplicate ids with 400', async () => {
  const res1 = createMockRes();
  await compareRooms({ query: { ids: '12' } }, res1, (e) => { throw e; });
  assert.equal(res1.statusCode, 400);

  const res2 = createMockRes();
  await compareRooms({ query: { ids: '12,12' } }, res2, (e) => { throw e; });
  assert.equal(res2.statusCode, 400);
});

test('compareRooms: returns 404 when fewer than 2 rooms exist', async () => {
  const origFindAll = Room.findAll;
  try {
    Room.findAll = async () => [{ id: 10 }];
    const res = createMockRes();
    await compareRooms({ query: { ids: '10,99' } }, res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  } finally {
    Room.findAll = origFindAll;
  }
});

test('compareRooms: returns ordered rooms (including RENTED) with landlord aggregate ratings and dynamic amenities', async () => {
  const origRoomFindAll = Room.findAll;
  const origReviewFindAll = Review.findAll;
  let reviewCall = 0;

  try {
    const mockRooms = [
      {
        id: 20, landlord_id: 2, title: 'Phòng B', description: '', price: 3200000, deposit: 3200000,
        area_sqm: 26, room_type: 'MINI_APARTMENT', max_occupants: 2,
        street_address: '20 Lý Thường Kiệt', district: 'Thủ Đức', province: 'TP. Hồ Chí Minh',
        latitude: 10.875, longitude: 106.801, room_status: 'RENTED',
        images: [], amenities: [{ name: 'WiFi' }, { name: 'Máy giặt' }],
        landlord: { id: 2, full_name: 'Chủ B', landlordProfile: { identity_card_number: '001234567890' } },
        setDataValue(k, v) { this[k] = v; },
      },
      {
        id: 10, landlord_id: 1, title: 'Phòng A', description: '', price: 2500000, deposit: 2500000,
        area_sqm: 20, room_type: 'PRIVATE_ROOM', max_occupants: 2,
        street_address: '10 Đường 6', district: 'Thủ Đức', province: 'TP. Hồ Chí Minh',
        latitude: 10.870, longitude: 106.802, room_status: 'AVAILABLE',
        images: [], amenities: [{ name: 'WiFi' }, { name: 'Điều hòa' }],
        landlord: { id: 1, full_name: 'Chủ A', landlordProfile: null },
        setDataValue(k, v) { this[k] = v; },
      },
    ];
    Room.findAll = async () => mockRooms;
    Review.findAll = async () => {
      reviewCall++;
      if (reviewCall === 1) {
        // attachReviewStats (per-room)
        return [{ room_id: 10, rating: 4 }];
      }
      // landlord aggregate ratings
      return [
        { rating: 5, room: { landlord_id: 2 } },
        { rating: 4, room: { landlord_id: 2 } },
        { rating: 4, room: { landlord_id: 1 } },
      ];
    };

    const res = createMockRes();
    await compareRooms({ query: { ids: '10,20', lat: '10.870', lng: '106.802' } }, res, (e) => { throw e; });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.rooms.length, 2);
    // Preserves requested order 10 then 20
    assert.equal(res.body.data.rooms[0].id, 10);
    assert.equal(res.body.data.rooms[1].id, 20);
    assert.equal(res.body.data.rooms[1].status, 'RENTED');
    assert.deepEqual(res.body.data.rooms[1].amenities, ['WiFi', 'Máy giặt']);
    assert.equal(res.body.data.rooms[1].landlord.average_rating, 4.5);
    assert.equal(res.body.data.rooms[1].landlord.review_count, 2);
    assert.equal(res.body.data.rooms[1].landlord.is_verified, true);
    assert.equal(res.body.data.rooms[0].landlord.average_rating, 4);
    assert.equal(res.body.data.rooms[0].landlord.is_verified, false);
    assert.equal(res.body.data.rooms[0].distance_km, 0);
  } finally {
    Room.findAll = origRoomFindAll;
    Review.findAll = origReviewFindAll;
  }
});
