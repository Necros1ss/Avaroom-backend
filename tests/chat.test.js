const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const { io: Client } = require('socket.io-client');

const env = require('../src/config/env');
const { sequelize } = require('../src/config/database');
const { User, Conversation, Message } = require('../src/models');
const initSocket = require('../src/socket');
const { isChatRateLimited, clearChatRateLimit } = require('../src/services/chat.service');
const { createOrGetConversation } = require('../src/controllers/chat.controller');

const signToken = (user) =>
  jwt.sign({ id: user.id, email: user.email, role: user.role }, env.JWT_SECRET, { expiresIn: '1h' });

const connectClient = (port, token) =>
  new Promise((resolve, reject) => {
    const client = Client(`http://127.0.0.1:${port}`, {
      auth: token ? { token } : {},
      transports: ['websocket'],
      reconnection: false,
    });
    client.once('connect', () => resolve(client));
    client.once('connect_error', (err) => {
      client.close();
      reject(err);
    });
  });

const emitWithAck = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, resolve));

const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

test('Realtime Chat: auth, IDOR, deduplicated delivery/read receipts, and mark_delivered', async () => {
  const users = {
    1: { id: '1', email: 'student@test.vn', full_name: 'SV', role: 'STUDENT', status: 'ACTIVE' },
    2: { id: '2', email: 'landlord@test.vn', full_name: 'CT', role: 'LANDLORD', status: 'ACTIVE' },
    3: { id: '3', email: 'admin@test.vn', full_name: 'AD', role: 'ADMIN', status: 'ACTIVE' },
    4: { id: '4', email: 'other@test.vn', full_name: 'SV2', role: 'STUDENT', status: 'ACTIVE' },
  };
  const conv = {
    id: '10',
    student_id: '1',
    landlord_id: '2',
    update: async () => {},
  };

  const orig = {
    userFindByPk: User.findByPk,
    convFindByPk: Conversation.findByPk,
    convFindAll: Conversation.findAll,
    msgCreate: Message.create,
    msgUpdate: Message.update,
    tx: sequelize.transaction,
  };

  const server = http.createServer();
  const io = initSocket(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const clients = [];
  try {
    clearChatRateLimit();
    User.findByPk = async (id) => users[Number(id)] || null;
    Conversation.findByPk = async (id) => (Number(id) === 10 ? conv : null);
    Conversation.findAll = async () => [];
    Message.create = async (data) => ({
      id: '99',
      ...data,
      created_at: new Date('2026-01-01T00:00:00.000Z'),
    });
    Message.update = async () => [1];
    sequelize.transaction = async () => ({
      commit: async () => {},
      rollback: async () => {},
    });

    // 1. Reject missing token & ADMIN role
    await assert.rejects(() => connectClient(port, null), /Missing token/);
    await assert.rejects(() => connectClient(port, signToken(users[3])), /Access denied/);

    // 2. Connect student (1), landlord (2), outsider (4)
    const studentSocket = await connectClient(port, signToken(users[1]));
    const landlordSocket = await connectClient(port, signToken(users[2]));
    const outsiderSocket = await connectClient(port, signToken(users[4]));
    clients.push(studentSocket, landlordSocket, outsiderSocket);

    // 3. Anti-IDOR & strict positive int validation on join_conversation
    const badJoin = await emitWithAck(studentSocket, 'join_conversation', { conversation_id: '10abc' });
    assert.equal(badJoin.success, false);
    assert.equal(badJoin.error, 'BAD_REQUEST');

    const idorJoin = await emitWithAck(outsiderSocket, 'join_conversation', { conversation_id: 10 });
    assert.equal(idorJoin.success, false);
    assert.equal(idorJoin.error, 'FORBIDDEN');

    const okJoin1 = await emitWithAck(studentSocket, 'join_conversation', { conversation_id: 10 });
    const okJoin2 = await emitWithAck(landlordSocket, 'join_conversation', { conversation_id: 10 });
    assert.equal(okJoin1.success, true);
    assert.equal(okJoin2.success, true);

    // 4. send_message: both in conversation_10 & personal rooms -> messages_delivered received ONCE
    let deliveredEvents = 0;
    let senderConvUpdated = 0;
    let recipientConvUpdated = 0;
    studentSocket.on('messages_delivered', () => { deliveredEvents += 1; });
    studentSocket.on('conversation_updated', () => { senderConvUpdated += 1; });
    landlordSocket.on('conversation_updated', () => { recipientConvUpdated += 1; });

    const sendAck = await emitWithAck(studentSocket, 'send_message', {
      conversation_id: 10,
      content: 'Chào anh, phòng còn không ạ?',
    });
    assert.equal(sendAck.success, true);
    assert.equal(sendAck.data.is_delivered, true);

    await waitMs(80);
    assert.equal(deliveredEvents, 1, 'sender must receive messages_delivered exactly once');
    assert.equal(senderConvUpdated, 1, 'sender devices should receive conversation_updated');
    assert.equal(recipientConvUpdated, 1, 'recipient should receive conversation_updated');

    // 5. mark_read: student is in both conversation_10 & user_1 -> messages_read received ONCE
    let readEvents = 0;
    studentSocket.on('messages_read', () => { readEvents += 1; });

    const readAck = await emitWithAck(landlordSocket, 'mark_read', { conversation_id: 10 });
    assert.equal(readAck.success, true);
    assert.equal(readAck.data.updated_count, 1);

    await waitMs(80);
    assert.equal(readEvents, 1, 'sender must receive messages_read exactly once');

    // 6. mark_delivered returns structured error message on invalid id
    const badDelivered = await emitWithAck(landlordSocket, 'mark_delivered', { conversation_id: 'abc' });
    assert.equal(badDelivered.success, false);
    assert.equal(badDelivered.error, 'BAD_REQUEST');
    assert.ok(badDelivered.message);
  } finally {
    clients.forEach((c) => c.close());
    io.close();
    server.close();
    User.findByPk = orig.userFindByPk;
    Conversation.findByPk = orig.convFindByPk;
    Conversation.findAll = orig.convFindAll;
    Message.create = orig.msgCreate;
    Message.update = orig.msgUpdate;
    sequelize.transaction = orig.tx;
  }
});

test('Shared chat rate limiter blocks 6th message within 2s across REST & Socket', () => {
  clearChatRateLimit();
  for (let i = 0; i < 5; i += 1) {
    assert.equal(isChatRateLimited('42'), false);
  }
  assert.equal(isChatRateLimited(42), true);
  clearChatRateLimit();
});

test('createOrGetConversation: rejects self-chat across BIGINT string/number and negative IDs', async () => {
  const run = async (body, userId = '5') => {
    let statusCode = 200;
    let jsonBody = null;
    const req = { userId, user: { role: 'STUDENT' }, body };
    const res = {
      status(code) { statusCode = code; return this; },
      json(payload) { jsonBody = payload; return this; },
    };
    await createOrGetConversation(req, res, (err) => { throw err; });
    return { statusCode, jsonBody };
  };

  const negRes = await run({ landlord_id: -1 });
  assert.equal(negRes.statusCode, 400);

  const selfRes = await run({ landlord_id: 5 }, '5');
  assert.equal(selfRes.statusCode, 400);
  assert.match(selfRes.jsonBody.message, /chính tài khoản/);
});

test('createOrGetConversation: allows STUDENT-to-STUDENT chat and matches existing reverse pair', async () => {
  const origFindUser = User.findByPk;
  const origFindConv = Conversation.findOne;
  const origCountMsg = Message.count;
  const origFindMsg = Message.findOne;
  let capturedWhere = null;

  try {
    User.findByPk = async (id) => ({
      id: String(id),
      full_name: 'Bạn cùng phòng',
      role: 'STUDENT',
      status: 'ACTIVE',
    });
    Conversation.findOne = async ({ where }) => {
      capturedWhere = where;
      return {
        id: '77',
        student_id: '8',
        landlord_id: '5',
        room_id: null,
        student: { id: '8', full_name: 'Bạn cùng phòng', role: 'STUDENT' },
        landlord: { id: '5', full_name: 'Người tìm', role: 'STUDENT' },
        room: null,
      };
    };
    Message.count = async () => 0;
    Message.findOne = async () => null;

    let statusCode = 0;
    let jsonBody = null;
    await createOrGetConversation(
      { userId: '5', user: { role: 'STUDENT' }, body: { recipient_id: 8 } },
      { status(code) { statusCode = code; return this; }, json(p) { jsonBody = p; return this; } },
      (err) => { throw err; }
    );

    assert.equal(statusCode, 200);
    assert.equal(jsonBody.success, true);
    assert.equal(jsonBody.data.partner.id, '8');
    const orSymbol = Object.getOwnPropertySymbols(capturedWhere)[0];
    assert.equal(capturedWhere[orSymbol].length, 2);
  } finally {
    User.findByPk = origFindUser;
    Conversation.findOne = origFindConv;
    Message.count = origCountMsg;
    Message.findOne = origFindMsg;
  }
});

test('createOrGetConversation: allows LANDLORD to initiate chat with STUDENT and rejects LANDLORD-to-LANDLORD', async () => {
  const origFindUser = User.findByPk;
  const origFindConv = Conversation.findOne;
  const origCreateConv = Conversation.create;
  const origFindByPkConv = Conversation.findByPk;
  const origTx = sequelize.transaction;
  let capturedWhere = null;
  let createdPayload = null;

  try {
    User.findByPk = async (id) => {
      if (Number(id) === 12) {
        return { id: '12', full_name: 'Sinh viên A', phone_number: '0901234567', role: 'STUDENT', status: 'ACTIVE' };
      }
      return { id: String(id), full_name: 'Chủ trọ khác', role: 'LANDLORD', status: 'ACTIVE' };
    };
    Conversation.findOne = async ({ where }) => {
      capturedWhere = where;
      return null;
    };
    sequelize.transaction = async () => ({
      commit: async () => {},
      rollback: async () => {},
    });
    Conversation.create = async (payload) => {
      createdPayload = payload;
      return { id: '91', ...payload };
    };
    Conversation.findByPk = async () => ({
      id: '91',
      student_id: '12',
      landlord_id: '20',
      room_id: null,
      student: { id: '12', full_name: 'Sinh viên A', phone_number: '0901234567', role: 'STUDENT' },
      landlord: { id: '20', full_name: 'Chủ trọ B', phone_number: '0988888888', role: 'LANDLORD' },
      room: null,
    });

    // 1. LANDLORD -> STUDENT succeeds (201)
    let statusCode = 0;
    let jsonBody = null;
    await createOrGetConversation(
      { userId: '20', user: { role: 'LANDLORD' }, body: { student_id: 12 } },
      { status(code) { statusCode = code; return this; }, json(p) { jsonBody = p; return this; } },
      (err) => { throw err; }
    );

    assert.equal(statusCode, 201);
    assert.equal(jsonBody.success, true);
    assert.equal(jsonBody.data.id, '91');
    assert.equal(jsonBody.data.partner.id, '12');
    assert.equal(createdPayload.student_id, 12);
    assert.equal(createdPayload.landlord_id, '20');
    const orSymbol = Object.getOwnPropertySymbols(capturedWhere)[0];
    assert.equal(capturedWhere[orSymbol].length, 2);

    // 2. LANDLORD -> LANDLORD rejected (400)
    let badStatus = 0;
    await createOrGetConversation(
      { userId: '20', user: { role: 'LANDLORD' }, body: { recipient_id: 30 } },
      { status(code) { badStatus = code; return this; }, json() { return this; } },
      (err) => { throw err; }
    );
    assert.equal(badStatus, 400);
  } finally {
    User.findByPk = origFindUser;
    Conversation.findOne = origFindConv;
    Conversation.create = origCreateConv;
    Conversation.findByPk = origFindByPkConv;
    sequelize.transaction = origTx;
  }
});
