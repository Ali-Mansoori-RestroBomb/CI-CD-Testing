// Naming a paired device and assigning the printers it drives (#30).
//
// This is the link that makes station routing physical. Agents report their own
// printer keys on connect and every build hardcodes ['bill','kot'], so two paired
// devices both claim 'kot' and race for the same ticket. Distinct owner-assigned
// keys are what let a station's printerKey resolve to a real machine.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, updatePrintAgent, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const req = (agentId, body) => ({ user: { restaurantId: rid }, params: { agentId }, body });

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ updatePrintAgent } = await import('./restaurant.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'KYC',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    printAgents: [
      { agentId: 'agent-1', token: 't1', platform: 'windows', printerKeys: ['bill', 'kot'] },
      { agentId: 'agent-2', token: 't2', platform: 'android', printerKeys: ['bill', 'kot'] },
    ],
  });
  rid = r._id.toString();
});

const agents = async () => (await Restaurant.findById(rid).lean()).printAgents;

describe('assigning printers to a device', () => {
  test('sets distinct keys so two devices stop claiming the same ticket', async () => {
    await updatePrintAgent(req('agent-1', { printerKeys: ['kot-tandoor'] }), mockRes(), (e) => { throw e; });
    await updatePrintAgent(req('agent-2', { printerKeys: ['kot-dessert'] }), mockRes(), (e) => { throw e; });

    const [a1, a2] = await agents();
    assert.deepEqual(a1.printerKeys, ['kot-tandoor']);
    assert.deepEqual(a2.printerKeys, ['kot-dessert']);
  });

  test('marks the entry manual so a reconnect cannot undo it', async () => {
    // agent:hello reports ['bill','kot'] on every connect; without this flag the
    // assignment would be wiped and routing would collapse to one printer.
    await updatePrintAgent(req('agent-1', { printerKeys: ['kot-tandoor'] }), mockRes(), (e) => { throw e; });
    assert.equal((await agents())[0].printerKeysManual, true);
  });

  test('renames a device — they all show as "Untitled device" otherwise', async () => {
    await updatePrintAgent(req('agent-1', { deviceLabel: 'Tandoor counter' }), mockRes(), (e) => { throw e; });
    assert.equal((await agents())[0].deviceLabel, 'Tandoor counter');
  });

  test('trims, de-dupes and drops blanks', async () => {
    await updatePrintAgent(req('agent-1', { printerKeys: [' kot-a ', 'kot-a', '', '  '] }), mockRes(), (e) => { throw e; });
    assert.deepEqual((await agents())[0].printerKeys, ['kot-a']);
  });

  test('touches only the addressed device', async () => {
    await updatePrintAgent(req('agent-1', { printerKeys: ['kot-tandoor'] }), mockRes(), (e) => { throw e; });
    assert.deepEqual((await agents())[1].printerKeys, ['bill', 'kot']);
  });
});

describe('refusals', () => {
  test('refuses an empty key list — a device with no printers can never print', async () => {
    const res = mockRes();
    await updatePrintAgent(req('agent-1', { printerKeys: [] }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.deepEqual((await agents())[0].printerKeys, ['bill', 'kot']);
  });

  test('refuses a non-array', async () => {
    const res = mockRes();
    await updatePrintAgent(req('agent-1', { printerKeys: 'kot' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('404s on an unknown device', async () => {
    const res = mockRes();
    await updatePrintAgent(req('nope', { printerKeys: ['x'] }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });

  test('rejects an empty body rather than silently doing nothing', async () => {
    const res = mockRes();
    await updatePrintAgent(req('agent-1', {}), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });
});
