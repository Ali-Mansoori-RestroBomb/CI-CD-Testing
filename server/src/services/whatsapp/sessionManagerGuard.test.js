import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('sessionManager single-instance guard', () => {
  let mongod, WhatsappInstance, SessionManager, lock;
  const KEY = 'restaurant_xyz';

  const mockFactory = async () => ({
    ev: { on: () => {} },
    sendMessage: async () => {},
    logout: async () => {},
  });

  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    WhatsappInstance = (await import('../../models/WhatsappInstance.js')).default;
    ({ SessionManager } = await import('./sessionManager.js'));
    lock = await import('./instanceLock.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await WhatsappInstance.deleteMany({}); });

  test('second process (different ownerToken) does NOT open a socket for the same instance', async () => {
    const a = new SessionManager();
    a.configure({ socketFactory: mockFactory, ownerToken: 'A' });
    const b = new SessionManager();
    b.configure({ socketFactory: mockFactory, ownerToken: 'B' });

    await a.link(KEY);
    assert.equal(a.sockets.has(KEY), true, 'A opened a socket');

    await b.link(KEY);
    assert.equal(b.sockets.has(KEY), false, 'B refused to open a duplicate socket (guard)');

    a.stopHeartbeat(); b.stopHeartbeat();
  });

  test('after the owner releases, another process can take over', async () => {
    const a = new SessionManager();
    a.configure({ socketFactory: mockFactory, ownerToken: 'A' });
    const b = new SessionManager();
    b.configure({ socketFactory: mockFactory, ownerToken: 'B' });

    await a.link(KEY);
    await lock.releaseInstanceLease(KEY, 'A');

    await b.link(KEY);
    assert.equal(b.sockets.has(KEY), true, 'B took over after release');

    a.stopHeartbeat(); b.stopHeartbeat();
  });
});
