// GET /print-agent/assignments — what the agent's setup screen is built from.
//
// The agent has to map each printer key to a physical printer, but it cannot see the
// dashboard and has no owner session. Without this it could only offer the two keys
// hardcoded into its wizard ('bill', 'kot'), which is why a seven-station kitchen
// could not be configured at all.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, getAgentAssignments, restaurant;

const AGENT_TOK = 'agent-token-abc';
const OTHER_TOK = 'agent-token-xyz';

const STATIONS = [
  { name: 'Tandoor', courseOrders: [1], chefCount: 2 },
  { name: 'Main Course', courseOrders: [2, 3], chefCount: 3 },
  { name: 'Desserts', courseOrders: [4], chefCount: 1 },
];

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ getAgentAssignments } = await import('./agentAssignments.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Restaurant.deleteMany({});
  restaurant = await Restaurant.create({
    name: 'Seven Printers', slug: 'seven-' + Date.now(),
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
    settings: { kitchen: { stations: STATIONS } },
    printAgents: [
      { token: AGENT_TOK, agentId: 'a-counter', deviceLabel: 'Counter PC', platform: 'windows',
        printerKeys: ['bill', 'kot', 'kot-tandoor'], createdAt: new Date() },
      { token: OTHER_TOK, agentId: 'a-phone', deviceLabel: 'Kitchen phone', platform: 'android',
        printerKeys: ['kot-desserts'], createdAt: new Date() },
    ],
  });
});

/** Minimal express double — the controller only reads headers and writes json/status. */
function callWith(headers) {
  const req = { headers, get: (h) => headers[h.toLowerCase()] };
  let statusCode = 200, body = null;
  const res = {
    status(c) { statusCode = c; return this; },
    json(b) { body = b; return this; },
  };
  return getAgentAssignments(req, res, (e) => { throw e; }).then(() => ({ statusCode, body }));
}

const bearer = (t) => ({ authorization: `Bearer ${t}` });

describe('authentication', () => {
  test('rejects a request with no token', async () => {
    const { statusCode } = await callWith({});
    assert.equal(statusCode, 401);
  });

  test('rejects an unknown token', async () => {
    const { statusCode } = await callWith(bearer('not-a-real-token'));
    assert.equal(statusCode, 401);
  });

  test('accepts the token in the x-agent-token header too', async () => {
    const { statusCode, body } = await callWith({ 'x-agent-token': AGENT_TOK });
    assert.equal(statusCode, 200);
    assert.equal(body.deviceLabel, 'Counter PC');
  });
});

describe('the payload the setup screen renders', () => {
  test('lists every printer the restaurant has, not just this device’s', async () => {
    // The owner may not have ticked the roles yet — the whole point is to let the PC
    // be configured first. Offering only assigned keys would restore the deadlock.
    const { body } = await callWith(bearer(AGENT_TOK));
    assert.deepEqual(
      body.printers.map((p) => p.key),
      ['bill', 'kot', 'kot-tandoor', 'kot-main-course', 'kot-desserts']
    );
  });

  test('labels each printer for a human', async () => {
    const { body } = await callWith(bearer(AGENT_TOK));
    const byKey = Object.fromEntries(body.printers.map((p) => [p.key, p.label]));
    assert.equal(byKey.bill, 'Counter / bill');
    assert.equal(byKey.kot, 'Main kitchen KOT');
    assert.equal(byKey['kot-tandoor'], 'Tandoor');
    assert.equal(byKey['kot-main-course'], 'Main Course');
  });

  test('marks which printers THIS device is assigned', async () => {
    const { body } = await callWith(bearer(AGENT_TOK));
    const assigned = body.printers.filter((p) => p.assigned).map((p) => p.key);
    assert.deepEqual(assigned, ['bill', 'kot', 'kot-tandoor']);
  });

  test('a second device sees the same list with its own assignment', async () => {
    const { body } = await callWith(bearer(OTHER_TOK));
    assert.equal(body.deviceLabel, 'Kitchen phone');
    assert.deepEqual(body.printers.filter((p) => p.assigned).map((p) => p.key), ['kot-desserts']);
  });

  test('carries the restaurant name so the operator knows which shop they are on', async () => {
    const { body } = await callWith(bearer(AGENT_TOK));
    assert.equal(body.restaurantName, 'Seven Printers');
  });

  test('never leaks another device’s token', async () => {
    const { body } = await callWith(bearer(AGENT_TOK));
    assert.ok(!JSON.stringify(body).includes(OTHER_TOK));
    assert.ok(!JSON.stringify(body).includes(AGENT_TOK));
  });
});

describe('a restaurant with no stations defined', () => {
  test('still offers the bill and main kitchen printers', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.kitchen.stations': [] } });
    const { body } = await callWith(bearer(AGENT_TOK));
    assert.deepEqual(body.printers.map((p) => p.key), ['bill', 'kot']);
  });
});

describe('a device paired on the deprecated single token', () => {
  test('is recognised and reports no assignment of its own', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { printAgentToken: 'legacy-tok' } });
    const { statusCode, body } = await callWith(bearer('legacy-tok'));
    assert.equal(statusCode, 200);
    assert.deepEqual(body.printers.map((p) => p.key).slice(0, 2), ['bill', 'kot']);
    assert.deepEqual(body.printers.filter((p) => p.assigned), []);
  });
});

/**
 * The agent is the only place a physical printer is bound to a key. If service
 * areas are missing from this payload, an owner can route a hall's bill to
 * `area-ac-hall-1` that no device will ever claim — it reroutes to the main
 * kitchen printer, silently, which is the failure this whole feature avoids.
 */
describe('assignments include service-area printers', () => {
  const withAreas = (areas) => Restaurant.updateOne(
    { _id: restaurant._id },
    { $set: { 'settings.serviceAreas': areas } },
  );

  test('offers a printer for each configured service area', async () => {
    await withAreas([{ name: 'AC Hall 1' }, { name: 'Main counter' }]);
    const { body } = await callWith(bearer(AGENT_TOK));
    const keys = body.printers.map((p) => p.key);
    assert.ok(keys.includes('area-ac-hall-1'), `expected area-ac-hall-1 in ${keys.join(', ')}`);
    assert.ok(keys.includes('area-main-counter'), `expected area-main-counter in ${keys.join(', ')}`);
  });

  test('labels an area printer by its area name', async () => {
    await withAreas([{ name: 'AC Hall 1' }]);
    const { body } = await callWith(bearer(AGENT_TOK));
    const row = body.printers.find((p) => p.key === 'area-ac-hall-1');
    assert.equal(row.label, 'AC Hall 1');
    assert.equal(row.hint, 'Service area');
  });

  test('an outlet with no areas gets exactly the roles it got before', async () => {
    const { body } = await callWith(bearer(AGENT_TOK));
    const keys = body.printers.map((p) => p.key);
    assert.ok(!keys.some((k) => k.startsWith('area-')), `unexpected area key in ${keys.join(', ')}`);
  });
});
