import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { EventEmitter } from 'node:events';
import { MongoMemoryServer } from 'mongodb-memory-server';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('sessionManager stale-socket protection', () => {
  let mongod, WhatsappInstance, SessionManager;
  const KEY = 'restaurant_stale';

  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    WhatsappInstance = (await import('../../models/WhatsappInstance.js')).default;
    ({ SessionManager } = await import('./sessionManager.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await WhatsappInstance.deleteMany({}); });

  function makeSm() {
    const socks = [];
    const factory = async () => {
      const s = { ev: new EventEmitter(), sendMessage: async () => {}, logout: async () => {}, end() {} };
      socks.push(s);
      return s;
    };
    const sm = new SessionManager();
    sm.configure({ socketFactory: factory, ownerToken: 'A' });
    return { sm, socks };
  }

  test('a stale (replaced) socket cannot flip a connected instance to logged_out', async () => {
    const { sm, socks } = makeSm();
    await sm.link(KEY);
    const s1 = socks[0];
    s1.ev.emit('connection.update', { connection: 'open' });
    await wait(30);
    assert.equal((await sm.getStatus(KEY)).status, 'connected', 'connected after first open');

    // Re-link in the same process → a new socket replaces the old one.
    await sm.link(KEY);
    const s2 = socks[1];
    s2.ev.emit('connection.update', { connection: 'open' });
    await wait(30);
    assert.equal((await sm.getStatus(KEY)).status, 'connected', 'still connected after relink');

    // The OLD socket fires a late loggedOut close — must be IGNORED (not the current socket).
    s1.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
    await wait(30);
    assert.equal((await sm.getStatus(KEY)).status, 'connected', 'stale close from replaced socket ignored');
    assert.equal(sm.ownerToken, 'A');
    const doc = await WhatsappInstance.findOne({ instanceKey: KEY }).lean();
    assert.equal(doc.ownerToken, 'A', 'lease NOT released by the stale close');

    sm.stopHeartbeat();
  });

  test('a close from the CURRENT socket still sets logged_out', async () => {
    const { sm, socks } = makeSm();
    await sm.link(KEY);
    const s1 = socks[0];
    s1.ev.emit('connection.update', { connection: 'open' });
    await wait(30);
    s1.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
    await wait(30);
    assert.equal((await sm.getStatus(KEY)).status, 'logged_out', 'current-socket loggedOut applies');
    sm.stopHeartbeat();
  });
});
