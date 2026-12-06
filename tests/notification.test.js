const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');

const env = require('../src/config/env');
const { User, Notification } = require('../src/models');
const notificationRoutes = require('../src/routes/notification.routes');
const { errorHandler, notFound } = require('../src/middleware/errorHandler');

const signToken = (user) =>
  jwt.sign({ id: user.id, email: user.email, role: user.role }, env.JWT_SECRET, { expiresIn: '1h' });

const buildTestServer = () => {
  const app = express();
  app.use(express.json());
  app.use('/api/notifications', notificationRoutes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
};

test('Module setup: src/app.js mounts /api/notifications and migration file exists', () => {
  const appSource = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
  assert.match(appSource, /app\.use\(['"]\/api\/notifications['"],\s*notificationRoutes\)/);

  const migrationPath = path.join(__dirname, '../migrations/005_create_notifications_table.sql');
  assert.equal(fs.existsSync(migrationPath), true);
  const migrationSql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS notifications/i);
  assert.match(migrationSql, /idx_notifications_user_created/i);
  assert.match(migrationSql, /idx_notifications_user_unread/i);
  assert.ok(User.associations.notifications, 'User should have hasMany notifications association');
  assert.ok(Notification.associations.user, 'Notification should belongTo user');
});

test('Notifications API: full suite (CRUD, pagination, filters, validation, RBAC, IDOR isolation)', async (t) => {
  const usersById = new Map([
    ['101', { id: '101', email: 'studentA@uit.edu.vn', role: 'STUDENT', status: 'ACTIVE' }],
    ['102', { id: '102', email: 'landlordB@avaroom.vn', role: 'LANDLORD', status: 'ACTIVE' }],
    ['999', { id: '999', email: 'admin@avaroom.vn', role: 'ADMIN', status: 'ACTIVE' }],
  ]);

  let store = [];
  const resetStore = () => {
    store = [
      {
        id: '1',
        user_id: '101',
        title: 'Lịch hẹn 1',
        content: 'Nội dung 1',
        type: 'APPOINTMENT',
        reference_id: '10',
        reference_type: 'APPOINTMENT',
        is_read: false,
        read_at: null,
        created_at: '2026-12-01T10:00:00.000Z',
      },
      {
        id: '2',
        user_id: '101',
        title: 'Tin nhắn 2',
        content: 'Nội dung 2',
        type: 'CHAT_MESSAGE',
        reference_id: '20',
        reference_type: 'CONVERSATION',
        is_read: true,
        read_at: '2026-12-01T12:00:00.000Z',
        created_at: '2026-12-02T10:00:00.000Z',
      },
      {
        id: '3',
        user_id: '101',
        title: 'Cảnh báo hệ thống 3',
        content: 'Nội dung 3',
        type: 'SYSTEM_ALERT',
        reference_id: null,
        reference_type: null,
        is_read: false,
        read_at: null,
        created_at: '2026-12-03T10:00:00.000Z',
      },
      {
        id: '4',
        user_id: '102',
        title: 'Duyệt phòng B',
        content: 'Phòng của chủ trọ B đã được duyệt',
        type: 'ROOM_APPROVAL',
        reference_id: '88',
        reference_type: 'ROOM',
        is_read: false,
        read_at: null,
        created_at: '2026-12-04T09:00:00.000Z',
      },
    ];
  };
  resetStore();

  const matchesWhere = (row, where = {}) => {
    if (where.id !== undefined && String(row.id) !== String(where.id)) return false;
    if (where.user_id !== undefined && String(row.user_id) !== String(where.user_id)) return false;
    if (where.is_read !== undefined && Boolean(row.is_read) !== Boolean(where.is_read)) return false;
    if (where.type !== undefined && row.type !== where.type) return false;
    return true;
  };

  const wrapModel = (row) => ({
    ...row,
    get() {
      return { ...this };
    },
    async save() {
      row.is_read = this.is_read;
      row.read_at = this.read_at;
      return this;
    },
  });

  const origFindUser = User.findByPk;
  const origFindAndCountAll = Notification.findAndCountAll;
  const origCount = Notification.count;
  const origFindOne = Notification.findOne;
  const origUpdate = Notification.update;
  const origDestroy = Notification.destroy;

  User.findByPk = async (id) => usersById.get(String(id)) || null;
  Notification.findAndCountAll = async ({ where, order, limit, offset }) => {
    let matched = store.filter((r) => matchesWhere(r, where));
    if (Array.isArray(order) && order.length > 0) {
      matched = [...matched].sort((a, b) => {
        const diff = new Date(b.created_at) - new Date(a.created_at);
        if (diff !== 0) return diff;
        return Number(b.id) - Number(a.id);
      });
    }
    const sliced = matched.slice(offset || 0, (offset || 0) + (limit || matched.length));
    return { count: matched.length, rows: sliced.map(wrapModel) };
  };
  Notification.count = async ({ where }) => store.filter((r) => matchesWhere(r, where)).length;
  Notification.findOne = async ({ where }) => {
    const found = store.find((r) => matchesWhere(r, where));
    return found ? wrapModel(found) : null;
  };
  Notification.update = async (values, { where }) => {
    let updated = 0;
    for (const row of store) {
      if (matchesWhere(row, where)) {
        Object.assign(row, values);
        updated++;
      }
    }
    return [updated];
  };
  Notification.destroy = async ({ where }) => {
    const before = store.length;
    store = store.filter((r) => !matchesWhere(r, where));
    return before - store.length;
  };

  const server = buildTestServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/notifications`;

  t.after(async () => {
    User.findByPk = origFindUser;
    Notification.findAndCountAll = origFindAndCountAll;
    Notification.count = origCount;
    Notification.findOne = origFindOne;
    Notification.update = origUpdate;
    Notification.destroy = origDestroy;
    await new Promise((resolve) => server.close(resolve));
  });

  const studentToken = signToken(usersById.get('101'));
  const landlordToken = signToken(usersById.get('102'));
  const adminToken = signToken(usersById.get('999'));

  const req = async (urlPath, { method = 'GET', token, body } = {}) => {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  };

  await t.test('1. Auth & RBAC: không token -> 401, ADMIN -> 403, STUDENT & LANDLORD -> 200', async () => {
    const noAuth = await req('');
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.json.success, false);

    const adminRes = await req('', { token: adminToken });
    assert.equal(adminRes.status, 403);
    assert.equal(adminRes.json.success, false);

    const studentRes = await req('', { token: studentToken });
    assert.equal(studentRes.status, 200);
    assert.equal(studentRes.json.success, true);

    const landlordRes = await req('', { token: landlordToken });
    assert.equal(landlordRes.status, 200);
    assert.equal(landlordRes.json.success, true);
    assert.equal(landlordRes.json.data.notifications.length, 1);
    assert.equal(landlordRes.json.data.notifications[0].id, 4);
  });

  await t.test('2. GET /api/notifications: phân trang, thứ tự mới nhất trước, BIGINT ép số, bỏ qua user_id giả mạo', async () => {
    resetStore();
    const page1 = await req('?page=1&limit=2&user_id=102', { token: studentToken });
    assert.equal(page1.status, 200);
    assert.equal(page1.json.data.unread_count, 2);
    assert.deepEqual(page1.json.data.pagination, {
      page: 1,
      limit: 2,
      total: 3,
      total_pages: 2,
      has_more: true,
    });
    assert.deepEqual(
      page1.json.data.notifications.map((n) => n.id),
      [3, 2]
    );
    assert.equal(typeof page1.json.data.notifications[0].id, 'number');
    assert.equal(page1.json.data.notifications[0].user_id, 101);

    const page2 = await req('?page=2&limit=2', { token: studentToken });
    assert.equal(page2.status, 200);
    assert.deepEqual(
      page2.json.data.notifications.map((n) => n.id),
      [1]
    );
    assert.equal(page2.json.data.pagination.has_more, false);
  });

  await t.test('3. GET /api/notifications: filter is_read và type', async () => {
    resetStore();
    const unreadOnly = await req('?is_read=false', { token: studentToken });
    assert.equal(unreadOnly.status, 200);
    assert.deepEqual(
      unreadOnly.json.data.notifications.map((n) => n.id),
      [3, 1]
    );

    const byType = await req('?type=CHAT_MESSAGE', { token: studentToken });
    assert.equal(byType.status, 200);
    assert.deepEqual(
      byType.json.data.notifications.map((n) => n.id),
      [2]
    );

    const invalidType = await req('?type=INVALID_TYPE', { token: studentToken });
    assert.equal(invalidType.status, 400);
    assert.equal(invalidType.json.success, false);
  });

  await t.test('4. GET /api/notifications/unread-count', async () => {
    resetStore();
    const resA = await req('/unread-count', { token: studentToken });
    assert.equal(resA.status, 200);
    assert.equal(resA.json.data.unread_count, 2);

    const resB = await req('/unread-count', { token: landlordToken });
    assert.equal(resB.status, 200);
    assert.equal(resB.json.data.unread_count, 1);
  });

  await t.test('5. PATCH /api/notifications/:id/read: đánh dấu đã đọc và giữ nguyên read_at khi gọi lại (idempotent)', async () => {
    resetStore();
    const first = await req('/1/read', { method: 'PATCH', token: studentToken });
    assert.equal(first.status, 200);
    assert.equal(first.json.data.is_read, true);
    assert.ok(first.json.data.read_at);

    const savedReadAt = first.json.data.read_at;
    await new Promise((r) => setTimeout(r, 15));

    const second = await req('/1/read', { method: 'PATCH', token: studentToken });
    assert.equal(second.status, 200);
    assert.equal(second.json.data.is_read, true);
    assert.equal(new Date(second.json.data.read_at).toISOString(), new Date(savedReadAt).toISOString());

    const alreadyRead = await req('/2/read', { method: 'PATCH', token: studentToken });
    assert.equal(alreadyRead.status, 200);
    assert.equal(alreadyRead.json.data.read_at, '2026-12-01T12:00:00.000Z');
  });

  await t.test('6. PATCH /api/notifications/read-all: chỉ cập nhật cho user hiện tại và trả updated_count', async () => {
    resetStore();
    const res = await req('/read-all', {
      method: 'PATCH',
      token: studentToken,
      body: { user_id: 102 },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.updated_count, 2);

    const unreadA = await req('/unread-count', { token: studentToken });
    assert.equal(unreadA.json.data.unread_count, 0);

    // Landlord B không bị ảnh hưởng
    const unreadB = await req('/unread-count', { token: landlordToken });
    assert.equal(unreadB.json.data.unread_count, 1);
  });

  await t.test('7. DELETE /api/notifications/:id và chống IDOR giữa User A và User B', async () => {
    resetStore();
    // User A không thể read hoặc delete thông báo #4 của User B -> 404 thống nhất
    const readOther = await req('/4/read', { method: 'PATCH', token: studentToken });
    assert.equal(readOther.status, 404);
    assert.equal(readOther.json.success, false);

    const deleteOther = await req('/4', { method: 'DELETE', token: studentToken });
    assert.equal(deleteOther.status, 404);
    assert.equal(deleteOther.json.success, false);

    // User A xóa thông báo #1 của chính mình -> 200
    const delOwn = await req('/1', { method: 'DELETE', token: studentToken });
    assert.equal(delOwn.status, 200);
    assert.equal(delOwn.json.data.id, 1);

    // Xóa lại lần nữa -> 404
    const delAgain = await req('/1', { method: 'DELETE', token: studentToken });
    assert.equal(delAgain.status, 404);
  });

  await t.test('8. Validation ID âm, ID 0, ID chữ, ID thập phân -> 400', async () => {
    for (const badId of ['-1', '0', 'abc', '1.5']) {
      const readRes = await req(`/${badId}/read`, { method: 'PATCH', token: studentToken });
      assert.equal(readRes.status, 400, `PATCH /${badId}/read phải trả 400`);

      const delRes = await req(`/${badId}`, { method: 'DELETE', token: studentToken });
      assert.equal(delRes.status, 400, `DELETE /${badId} phải trả 400`);
    }
  });
});
