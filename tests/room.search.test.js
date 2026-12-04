const test = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');

const { sequelize } = require('../src/config/database');
const { buildRoomSearchQuery, formatRoomForApp } = require('../src/controllers/room.controller');

test('buildRoomSearchQuery: supports radius geo search (lat, lng, radius_km)', async () => {
  const res = await buildRoomSearchQuery({
    lat: '10.7716',
    lng: '106.6934',
    radius_km: '3',
  });

  assert.equal(res.emptyResult, false);
  assert.ok(res.haversineSql, 'should generate Haversine SQL');
  assert.ok(Array.isArray(res.where[Op.and]) && res.where[Op.and].length >= 3);
});

test('buildRoomSearchQuery: supports Map View bounding box (sw_lat, sw_lng, ne_lat, ne_lng)', async () => {
  const res = await buildRoomSearchQuery({
    sw_lat: '10.70',
    sw_lng: '106.60',
    ne_lat: '10.85',
    ne_lng: '106.75',
  });

  assert.equal(res.emptyResult, false);
  assert.equal(res.haversineSql, null);
  assert.equal(res.where[Op.and].length, 2);
});

test('buildRoomSearchQuery: resolves university_id coordinates and handles missing university', async () => {
  const originalQuery = sequelize.query;
  try {
    sequelize.query = async () => [[{ latitude: 10.87, longitude: 106.803 }]];
    const found = await buildRoomSearchQuery({ university_id: '1', radius_km: '2' });
    assert.equal(found.emptyResult, false);
    assert.ok(found.haversineSql.includes('10.87'));

    sequelize.query = async () => [[]];
    const missing = await buildRoomSearchQuery({ university_id: '9999' });
    assert.equal(missing.emptyResult, true);
  } finally {
    sequelize.query = originalQuery;
  }
});

test('buildRoomSearchQuery: supports amenity flags, amenity_ids, and amenities names', async () => {
  const res = await buildRoomSearchQuery({
    has_wifi: 'true',
    has_ac: '1',
    amenity_ids: '2,5',
    amenities: 'ban công',
  });

  assert.equal(res.emptyResult, false);
  assert.equal(res.where[Op.and].length, 5);
});

test('formatRoomForApp: includes rounded distance_km only when present', () => {
  const baseRoom = {
    id: 1,
    landlord_id: 2,
    title: 'Test Room',
    description: 'Desc',
    street_address: '123 ABC',
    ward: 'P1',
    district: 'Q1',
    province: 'TP. HCM',
    price: 3000000,
    area_sqm: 20,
    room_type: 'PRIVATE_ROOM',
    max_occupants: 2,
    latitude: 10.77,
    longitude: 106.69,
    room_status: 'AVAILABLE',
    images: [],
    amenities: [{ name: 'WiFi tốc độ cao' }],
  };

  const withoutDist = formatRoomForApp(baseRoom);
  assert.equal(withoutDist.has_wifi, true);
  assert.equal('distance_km' in withoutDist, false);

  const withDist = formatRoomForApp({ ...baseRoom, distance_km: 1.23456 });
  assert.equal(withDist.distance_km, 1.23);
});
