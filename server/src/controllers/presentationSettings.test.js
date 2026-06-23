import { describe, test, before, after } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

const PALETTE = ['#ef4444','#3b82f6','#22c55e','#f59e0b','#8b5cf6','#ec4899','#14b8a6','#94a3b8'];

let mongoServer;

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

function mockReqRes(restaurantId, body) {
  const req = {
    user: { restaurantId: typeof restaurantId === 'string' ? new mongoose.Types.ObjectId(restaurantId) : restaurantId },
    body,
  };
  const res = {
    status() { return this; },
    json(data) { this.jsonData = data; return this; },
    data: {},
  };
  return { req, res };
}

describe('presentationSettings', () => {
  test('categoryColors keeps only palette colours', async () => {
    const r = await Restaurant.create({
      name: 'Cafe',
      segment: 'cafe',
      owner: { name: 'Test', email: 'test@test.com', phone: '9999999999', passwordHash: 'dummy' }
    });
    const body = { settings: { categoryColors: { 'Hot Drinks': '#ef4444', 'Cold Drinks': '#123456' } } };
    const { req, res } = mockReqRes(r._id.toString(), body);
    await patchMe(req, res, (e) => { if (e) throw e; });
    const after1 = await Restaurant.findById(r._id);
    const cc = after1.settings.categoryColors instanceof Map ? Object.fromEntries(after1.settings.categoryColors) : after1.settings.categoryColors;
    assert.equal(cc['Hot Drinks'], '#ef4444');
    assert.ok(!('Cold Drinks' in cc)); // off-palette dropped
  });

  test('billLayout gains businessName + showUpiQr', async () => {
    const r = await Restaurant.create({
      name: 'Cafe',
      segment: 'cafe',
      owner: { name: 'Test', email: 'test2@test.com', phone: '9999999999', passwordHash: 'dummy' }
    });
    const { req, res } = mockReqRes(r._id.toString(), { settings: { billLayout: { businessName: 'KEBABJI', showUpiQr: false } } });
    await patchMe(req, res, (e) => { if (e) throw e; });
    const after1 = await Restaurant.findById(r._id);
    assert.equal(after1.settings.billLayout.businessName, 'KEBABJI');
    assert.equal(after1.settings.billLayout.showUpiQr, false);
  });

  test('billLayout businessName length capped at 120', async () => {
    const r = await Restaurant.create({
      name: 'Cafe',
      segment: 'cafe',
      owner: { name: 'Test', email: 'test3@test.com', phone: '9999999999', passwordHash: 'dummy' }
    });
    const longName = 'A'.repeat(200);
    const { req, res } = mockReqRes(r._id.toString(), { settings: { billLayout: { businessName: longName } } });
    await patchMe(req, res, (e) => { if (e) throw e; });
    const after1 = await Restaurant.findById(r._id);
    assert.ok(after1.settings.billLayout.businessName.length <= 120, `Expected <= 120 chars, got ${after1.settings.billLayout.businessName.length}`);
  });
});
