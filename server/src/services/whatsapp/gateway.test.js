import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import WhatsappSendLog from '../../models/WhatsappSendLog.js';
import WhatsappOptIn from '../../models/WhatsappOptIn.js';
import { setConsent } from './consent.service.js';
import { whatsappGateway } from './gateway.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await WhatsappInstance.deleteMany({}); await WhatsappSendLog.deleteMany({}); await WhatsappOptIn.deleteMany({});
  whatsappGateway.__setSender(async () => ({ ok: true })); // fake sendRaw
  whatsappGateway.__setSleeper(async () => {}); // no real delay
});
const rid = new mongoose.Types.ObjectId();
const noon = Date.UTC(2026, 6, 6, 12, 0, 0);

test('blocks when instance not connected', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connecting' });
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.status, 'blocked'); assert.equal(r.reason, 'not_connected');
});

test('blocks a recipient who has opted OUT', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon - 30 * 86400000) });
  await setConsent(rid, '9876543210', 'out', 'test');
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.reason, 'not_opted_in');
});

test('sends when connected + opted in; writes a send log and increments warmup', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon - 30 * 86400000) });
  await setConsent(rid, '9876543210', 'in', 'test');
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.status, 'sent');
  const inst = await WhatsappInstance.findOne({ instanceKey: 'r1' });
  assert.equal(inst.warmup.dailyCount, 1);
  assert.equal(await WhatsappSendLog.countDocuments({ instanceKey: 'r1', status: 'sent' }), 1);
});

test('safe mode (new number) blocks a recipient without an EXPLICIT opt-in', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon) }); // age 0 → safe mode
  // no consent record → opt-out model would allow, but safe mode requires explicit 'in'
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.status, 'blocked'); assert.equal(r.reason, 'safe_mode_no_optin');
});

test('safe mode allows a recipient with an explicit opt-in', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon) });
  await setConsent(rid, '9876543210', 'in', 'fast_pos');
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.status, 'sent');
});

test('isInSafeMode reflects the number age', async () => {
  await WhatsappInstance.create({ instanceKey: 'new1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon) });
  await WhatsappInstance.create({ instanceKey: 'old1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon - 30 * 86400000) });
  assert.equal(await whatsappGateway.isInSafeMode('new1', noon), true);
  assert.equal(await whatsappGateway.isInSafeMode('old1', noon), false);
});

test('a failed send decays health and auto-pauses (cooling) past the floor', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon - 30 * 86400000), healthScore: 50 });
  await setConsent(rid, '9876543210', 'in', 'test');
  whatsappGateway.__setSender(async () => ({ ok: false, error: 'boom' })); // send fails
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.status, 'failed');
  const inst = await WhatsappInstance.findOne({ instanceKey: 'r1' });
  assert.equal(inst.healthScore, 35); // 50 - 15
  assert.equal(inst.status, 'cooling'); // below floor 40
});

test('quiet hours block at 23:00 IST unless allowQuietHours is passed', async () => {
  const late = Date.UTC(2026, 9, 27, 17, 30); // 23:00 IST
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(late - 30 * 86400000) });
  await setConsent(rid, '9876543210', 'in', 'test');
  let calls = 0;
  whatsappGateway.__setSender(async () => { calls++; return { ok: true }; });
  const send = (extra) => whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: late, rng: () => 0.5, ...extra });
  const blocked = await send({});
  assert.equal(blocked.status, 'blocked'); assert.equal(blocked.reason, 'quiet_hours');
  assert.equal(calls, 0);
  const sent = await send({ allowQuietHours: true });
  assert.equal(sent.status, 'sent');
  assert.equal(calls, 1);
});
