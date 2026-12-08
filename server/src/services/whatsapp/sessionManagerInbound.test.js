/**
 * B5.1 (#210) — the socket's `messages.upsert` reaches listeners as `inbound`.
 *
 * The manager only reads the envelope and re-emits: what a reply MEANS is
 * Chotu's business (C8), and a socket layer that knew about day scores would
 * have to be changed every time the vocabulary grows.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('sessionManager inbound', () => {
  let mongod, WhatsappInstance, SessionManager;
  const KEY = 'platform';
  const JID = '919876543210@s.whatsapp.net';

  /** A socket whose event handlers we can fire by hand. */
  const makeFactory = (handlers) => async () => ({
    ev: { on: (ev, fn) => { (handlers[ev] ||= []).push(fn); }, removeAllListeners: () => {} },
    sendMessage: async () => {},
    logout: async () => {},
    end: () => {},
  });

  const upsert = (text, over = {}) => ({
    type: 'notify',
    messages: [{ key: { remoteJid: JID, fromMe: false, id: 'M1', ...(over.key || {}) }, message: { conversation: text }, messageTimestamp: 1763040000 }],
  });

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    WhatsappInstance = (await import('../../models/WhatsappInstance.js')).default;
    ({ SessionManager } = await import('./sessionManager.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await WhatsappInstance.deleteMany({}); });

  async function linked() {
    const handlers = {};
    const m = new SessionManager();
    m.configure({ socketFactory: makeFactory(handlers), ownerToken: `T${Math.random()}` });
    await m.link(KEY);
    return { m, fire: (u) => handlers['messages.upsert'].forEach((fn) => fn(u)) };
  }

  test('a readable message is emitted with its instance key', async () => {
    const { m, fire } = await linked();
    const seen = [];
    m.on('inbound', (e) => seen.push(e));
    fire(upsert('4'));
    assert.deepEqual(seen, [{ instanceKey: KEY, message: seen[0]?.message }]);
    assert.equal(seen[0].message.text, '4');
    assert.equal(seen[0].message.phone, '919876543210');
    m.stopHeartbeat();
  });

  test('noise the reader drops never becomes an event', async () => {
    const { m, fire } = await linked();
    const seen = [];
    m.on('inbound', (e) => seen.push(e));
    fire({ type: 'append', messages: upsert('4').messages });        // history sync
    fire(upsert('4', { key: { fromMe: true } }));                     // our own send
    fire(upsert('4', { key: { remoteJid: '12036@g.us' } }));          // a group
    assert.deepEqual(seen, []);
    m.stopHeartbeat();
  });

  test('a malformed payload does not throw into the socket', async () => {
    const { m, fire } = await linked();
    assert.doesNotThrow(() => fire(undefined));
    assert.doesNotThrow(() => fire({ type: 'notify', messages: 'nope' }));
    m.stopHeartbeat();
  });
});
