import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { EventEmitter } from 'node:events';
import { MongoMemoryServer } from 'mongodb-memory-server';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const conflict = { error: { output: { statusCode: 440 } } }; // DisconnectReason.connectionReplaced
const transient = { error: { output: { statusCode: 428 } } }; // connectionClosed

describe('sessionManager reconnect circuit-breaker', () => {
  let mongod, WhatsappInstance, SessionManager;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    WhatsappInstance = (await import('../../models/WhatsappInstance.js')).default;
    ({ SessionManager } = await import('./sessionManager.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await WhatsappInstance.deleteMany({}); });

  test('trips after 3 conflict/replaced closes → pauses (cooling), no more reconnect', async () => {
    const sm = new SessionManager();
    sm.configure({ ownerToken: 'A' });
    let opened = null;
    sm.on('circuit_open', (e) => { opened = e; });

    sm._scheduleReconnect('k', conflict); // attempt 1, conflict 1
    sm._scheduleReconnect('k', conflict); // attempt 2, conflict 2
    sm._scheduleReconnect('k', conflict); // attempt 3, conflict 3 → circuit opens
    await wait(20);

    assert.ok(opened, 'circuit_open emitted');
    assert.equal(opened.conflicts, 3);
    assert.equal(sm.reconnect.has('k'), false, 'reconnect state cleared (no pending timer)');
    const inst = await WhatsappInstance.findOne({ instanceKey: 'k' });
    assert.equal(inst.status, 'cooling');
  });

  test('trips after MAX_ATTEMPTS non-conflict closes', async () => {
    const sm = new SessionManager();
    sm.configure({ ownerToken: 'A' });
    let opened = null;
    sm.on('circuit_open', (e) => { opened = e; });
    for (let i = 0; i < 6; i++) sm._scheduleReconnect('k2', transient);
    await wait(20);
    assert.ok(opened, 'circuit opened on attempt count');
    assert.equal(opened.conflicts, 0);
    assert.ok(opened.attempts >= 6);
  });

  test('a healthy open resets the breaker and sets linkedAt only once', async () => {
    const socks = [];
    const factory = async () => { const s = { ev: new EventEmitter(), sendMessage: async () => {}, logout: async () => {}, end() {} }; socks.push(s); return s; };
    const sm = new SessionManager();
    sm.configure({ socketFactory: factory, ownerToken: 'A' });

    await sm.link('k3');
    const s = socks[0];
    s.ev.emit('connection.update', { connection: 'open' });
    await wait(20);
    const first = (await WhatsappInstance.findOne({ instanceKey: 'k3' })).linkedAt;
    assert.ok(first, 'linkedAt set on first open');
    assert.equal(sm.reconnect.has('k3'), false, 'breaker reset on open');

    // A second open (e.g. after a transient reconnect) must NOT move linkedAt.
    s.ev.emit('connection.update', { connection: 'open' });
    await wait(20);
    const second = (await WhatsappInstance.findOne({ instanceKey: 'k3' })).linkedAt;
    assert.equal(+second, +first, 'linkedAt unchanged on subsequent opens');

    sm.stopHeartbeat();
  });
});
