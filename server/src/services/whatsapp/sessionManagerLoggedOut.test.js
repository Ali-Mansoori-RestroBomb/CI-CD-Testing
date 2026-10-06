/**
 * A number WhatsApp logs out (close code 401 — unlinked from the phone, or
 * dropped by WhatsApp) used to keep its dead login keys in WhatsappAuthState.
 * Every later "Link WhatsApp" reused them, WhatsApp refused them instantly
 * (401 again), and no QR was ever produced — the Settings screen sat on
 * "Starting…" forever (Sip & Kush, Evershine, KEBABJI, Bestie Toastie,
 * 2026-10-05).
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { EventEmitter } from 'node:events';
import { MongoMemoryServer } from 'mongodb-memory-server';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const loggedOut = { error: { output: { statusCode: 401 } } };

describe('sessionManager — logged-out numbers can be re-linked', () => {
  let mongod, WhatsappInstance, WhatsappAuthState, SessionManager;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    WhatsappInstance = (await import('../../models/WhatsappInstance.js')).default;
    WhatsappAuthState = (await import('../../models/WhatsappAuthState.js')).default;
    ({ SessionManager } = await import('./sessionManager.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await WhatsappInstance.deleteMany({}); await WhatsappAuthState.deleteMany({}); });

  function harness() {
    const socks = [];
    const seenCreds = [];
    const factory = async (opts) => {
      seenCreds.push(opts.auth.creds);
      const s = { ev: new EventEmitter(), sendMessage: async () => {}, logout: async () => {}, end() {} };
      socks.push(s);
      return s;
    };
    const sm = new SessionManager();
    sm.configure({ socketFactory: factory, ownerToken: 'A' });
    return { sm, socks, seenCreds };
  }

  test('a 401 close forgets the dead login keys and the link date', async () => {
    const { sm, socks } = harness();
    await WhatsappInstance.create({ instanceKey: 'k', purpose: 'restaurant', status: 'connected', linkedAt: new Date('2026-07-06') });
    await WhatsappAuthState.create({ instanceKey: 'k', creds: { me: { id: 'old' } } });

    await sm.link('k');
    socks[0].ev.emit('connection.update', { connection: 'close', lastDisconnect: loggedOut });
    await wait(30);

    const inst = await WhatsappInstance.findOne({ instanceKey: 'k' }).lean();
    assert.equal(inst.status, 'logged_out');
    assert.equal(inst.linkedAt, null, 'a re-link starts warm-up again');
    assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: 'k' }), 0, 'dead keys removed');
  });

  test('linking a number already stuck at logged_out starts from fresh keys (gets a QR)', async () => {
    const { sm, seenCreds } = harness();
    // State left behind before this fix: logged_out, but the dead keys still stored.
    await WhatsappInstance.create({ instanceKey: 'k2', purpose: 'restaurant', status: 'logged_out', linkedAt: new Date('2026-07-06') });
    await WhatsappAuthState.create({ instanceKey: 'k2', creds: { me: { id: 'old' }, registered: true } });

    await sm.link('k2');

    assert.equal(seenCreds[0].me, undefined, 'socket opened with fresh creds, not the dead session');
    assert.equal((await WhatsappInstance.findOne({ instanceKey: 'k2' }).lean()).linkedAt, null);
  });

  test('a transient reconnect of a live number keeps its keys', async () => {
    const { sm, seenCreds } = harness();
    await WhatsappInstance.create({ instanceKey: 'k3', purpose: 'restaurant', status: 'connecting', linkedAt: new Date('2026-07-06') });
    await WhatsappAuthState.create({ instanceKey: 'k3', creds: { me: { id: 'live' } } });

    await sm.link('k3');

    assert.equal(seenCreds[0].me?.id, 'live');
    assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: 'k3' }), 1);
  });
});
