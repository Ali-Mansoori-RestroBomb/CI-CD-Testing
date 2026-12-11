import { test, before, after, beforeEach, describe, mock } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappAuthState from '../../models/WhatsappAuthState.js';
import WhatsappAuthKey from '../../models/WhatsappAuthKey.js';
import { useMongoAuthState, clearMongoAuthState } from './mongoAuthState.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await WhatsappAuthState.deleteMany({}); });

test('fresh instance returns creds and empty keys; saveCreds persists', async () => {
  const { state, saveCreds } = await useMongoAuthState('k1');
  assert.ok(state.creds); // initAuthCreds shape
  await saveCreds();
  assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: 'k1' }), 1);
});

test('keys.set then keys.get round-trips a value', async () => {
  const { state } = await useMongoAuthState('k2');
  await state.keys.set({ 'app-state-sync-key': { id1: { keyData: 'abc' } } });
  const got = await state.keys.get('app-state-sync-key', ['id1']);
  assert.deepEqual(got.id1, { keyData: 'abc' });
});

test('clear removes the persisted state', async () => {
  const { saveCreds } = await useMongoAuthState('k3');
  await saveCreds();
  await clearMongoAuthState('k3');
  assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: 'k3' }), 0);
});

describe('keys in their own rows (WHATSAPP_AUTH_KEY_ROWS)', () => {
  const ON = 'kr';
  beforeEach(async () => { await WhatsappAuthKey.deleteMany({}); process.env.WHATSAPP_AUTH_KEY_ROWS = ON; });
  after(() => { delete process.env.WHATSAPP_AUTH_KEY_ROWS; });

  const reopen = async (k = ON) => (await useMongoAuthState(k)).state;

  test('off by default: an instance not listed stores keys the old way', async () => {
    const { state } = await useMongoAuthState('other');
    await state.keys.set({ session: { a: { v: 1 } } });
    assert.equal(await WhatsappAuthKey.countDocuments({}), 0);
    assert.deepEqual((await WhatsappAuthState.findOne({ instanceKey: 'other' }).lean()).keys.session.a, { v: 1 });
  });

  test('"all" turns it on for every instance', async () => {
    process.env.WHATSAPP_AUTH_KEY_ROWS = 'all';
    const { state } = await useMongoAuthState('anything');
    await state.keys.set({ session: { a: { v: 1 } } });
    assert.equal(await WhatsappAuthKey.countDocuments({ instanceKey: 'anything' }), 1);
  });

  test('one changed key writes one row and leaves the big record alone', async () => {
    const { state } = await useMongoAuthState(ON);
    const big = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`s${i}`, { v: i }]));
    await state.keys.set({ session: big });
    const before = await WhatsappAuthState.findOne({ instanceKey: ON }).lean();
    const spy = mock.method(WhatsappAuthKey.collection, 'bulkWrite');
    await state.keys.set({ session: { s1: { v: 'changed' } } });
    assert.equal(spy.mock.calls.length, 1);
    assert.equal(spy.mock.calls[0].arguments[0].length, 1, 'only the changed key is sent');
    spy.mock.restore();
    const after = await WhatsappAuthState.findOne({ instanceKey: ON }).lean();
    assert.deepEqual(after?.keys ?? null, before?.keys ?? null);
    assert.equal(await WhatsappAuthKey.countDocuments({ instanceKey: ON }), 500);
  });

  test('saving creds does not write the keys', async () => {
    const { state, saveCreds } = await useMongoAuthState(ON);
    await state.keys.set({ session: { a: { v: 1 } } });
    await saveCreds();
    const doc = await WhatsappAuthState.findOne({ instanceKey: ON }).lean();
    assert.ok(doc.creds);
    assert.deepEqual(doc.keys, {});
  });

  test('survives a restart, including Buffers and ids with dots', async () => {
    const buf = Buffer.from([1, 2, 3, 250]);
    const { state } = await useMongoAuthState(ON);
    await state.keys.set({ session: { '919820000000.0:12': { record: buf, n: 7 } }, 'pre-key': { 5: { private: buf } } });
    const again = await reopen();
    const got = await again.keys.get('session', ['919820000000.0:12']);
    assert.ok(Buffer.isBuffer(got['919820000000.0:12'].record));
    assert.deepEqual([...got['919820000000.0:12'].record], [...buf]);
    assert.ok(Buffer.isBuffer((await again.keys.get('pre-key', [5]))['5'].private));
  });

  test('a null value deletes the key', async () => {
    const { state } = await useMongoAuthState(ON);
    await state.keys.set({ session: { a: { v: 1 }, b: { v: 2 } } });
    await state.keys.set({ session: { a: null } });
    assert.deepEqual(await state.keys.get('session', ['a']), {});
    assert.equal(await WhatsappAuthKey.countDocuments({ instanceKey: ON }), 1);
    assert.deepEqual(await (await reopen()).keys.get('session', ['a']), {});
  });

  test('existing keys move across, so a store does not have to scan the QR again', async () => {
    const { state, saveCreds } = await useMongoAuthState('mv');
    const buf = Buffer.from([9, 8, 7]);
    await state.keys.set({ session: { '91.0:1': { record: buf } }, 'pre-key': { 1: { x: 1 } } });
    await saveCreds();
    const old = (await WhatsappAuthState.findOne({ instanceKey: 'mv' }).lean()).keys;
    process.env.WHATSAPP_AUTH_KEY_ROWS = 'mv';
    const moved = await reopen('mv');
    assert.deepEqual([...(await moved.keys.get('session', ['91.0:1']))['91.0:1'].record], [...buf]);
    assert.equal(await WhatsappAuthKey.countDocuments({ instanceKey: 'mv' }), 2);
    const doc = await WhatsappAuthState.findOne({ instanceKey: 'mv' }).lean();
    assert.ok(doc.keysMovedAt);
    assert.deepEqual(doc.keys, old, 'the old copy stays as a backup');
    // A second start does not move them again over newer values.
    await moved.keys.set({ 'pre-key': { 1: { x: 2 } } });
    assert.deepEqual((await (await reopen('mv')).keys.get('pre-key', [1]))['1'], { x: 2 });
  });

  test('a move that died halfway is simply redone', async () => {
    await WhatsappAuthState.create({ instanceKey: 'half', creds: {}, keys: { session: { a: { v: 1 }, b: { v: 2 } } } });
    await WhatsappAuthKey.create({ instanceKey: 'half', type: 'session', id: 'a', value: { v: 'stale' } });
    process.env.WHATSAPP_AUTH_KEY_ROWS = 'half';
    const s = await reopen('half');
    assert.deepEqual((await s.keys.get('session', ['a'])).a, { v: 1 });
    assert.deepEqual((await s.keys.get('session', ['b'])).b, { v: 2 });
  });

  test('switching it off puts the newest keys back the old way', async () => {
    process.env.WHATSAPP_AUTH_KEY_ROWS = 'back';
    const on = await reopen('back');
    await on.keys.set({ session: { a: { v: 'newest' } } });
    delete process.env.WHATSAPP_AUTH_KEY_ROWS;
    const off = await reopen('back');
    assert.deepEqual((await off.keys.get('session', ['a'])).a, { v: 'newest' });
    const doc = await WhatsappAuthState.findOne({ instanceKey: 'back' }).lean();
    assert.equal(doc.keys.session.a.v, 'newest');
    assert.equal(doc.keysMovedAt ?? null, null);
    assert.equal(await WhatsappAuthKey.countDocuments({ instanceKey: 'back' }), 0);
  });

  test('clear removes the rows too', async () => {
    const { state, saveCreds } = await useMongoAuthState(ON);
    await state.keys.set({ session: { a: { v: 1 } } });
    await saveCreds();
    await clearMongoAuthState(ON);
    assert.equal(await WhatsappAuthKey.countDocuments({ instanceKey: ON }), 0);
    assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: ON }), 0);
  });

  test('two instances never see each other\'s keys', async () => {
    process.env.WHATSAPP_AUTH_KEY_ROWS = 'one,two';
    const one = await reopen('one'); const two = await reopen('two');
    await one.keys.set({ session: { same: { who: 'one' } } });
    await two.keys.set({ session: { same: { who: 'two' } } });
    assert.equal((await (await reopen('one')).keys.get('session', ['same'])).same.who, 'one');
    await clearMongoAuthState('one');
    assert.equal((await (await reopen('two')).keys.get('session', ['same'])).same.who, 'two');
  });
});
