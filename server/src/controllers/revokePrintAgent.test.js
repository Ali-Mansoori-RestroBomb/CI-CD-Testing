import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('revokePrintAgent', () => {
  let mongoServer, Restaurant, revokePrintAgent;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ revokePrintAgent } = await import('./restaurant.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(c) { this.statusCode = c; return this; },
      json(p) { this._json = p; return this; },
    };
  }

  test('removes the matching agent from printAgents[]', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'rev-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [
        { token: 't1', agentId: 'a1', platform: 'windows', createdAt: new Date() },
        { token: 't2', agentId: 'a2', platform: 'android', createdAt: new Date() },
      ],
    });
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { agentId: 'a1' },
    };
    const res = mockRes();
    await revokePrintAgent(req, res, () => {});
    assert.equal(res.statusCode, 200);

    const fresh = await Restaurant.findById(r._id);
    assert.equal(fresh.printAgents.length, 1);
    assert.equal(fresh.printAgents[0].agentId, 'a2');
  });

  test('returns 404 if no matching agentId', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'rev-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [],
    });
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { agentId: 'nope' },
    };
    const res = mockRes();
    await revokePrintAgent(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });
});
