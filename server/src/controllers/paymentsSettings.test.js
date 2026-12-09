import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('patchMe discounts + paymentConfig', () => {
  let mongoServer, Restaurant, patchMe;
  before(async () => { mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongoServer.getUri()); Restaurant = (await import('../models/Restaurant.js')).default; ({ patchMe } = await import('./restaurant.controller.js')); });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });
  function res() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

  test('discount presets: valid saved, invalid dropped', async () => {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { settings: { discounts: [
      { name: '10% off', type: 'percent', value: 10, maxAmount: 100, enabled: true },
      { name: '', type: 'percent', value: 5 },
      { name: 'Bad', type: 'banana', value: 5 },
      { name: 'NaN', type: 'flat', value: 'x' },
    ] } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.settings.discounts.length, 1);
    assert.equal(fresh.settings.discounts[0].name, '10% off');
  });

  test('upiId saved on paymentConfig', async () => {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { paymentConfig: { upiId: 'cafe@okhdfc' } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.paymentConfig.upiId, 'cafe@okhdfc');
  });

  test('upiQrImageUrl saved on paymentConfig', async () => {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { paymentConfig: { upiQrImageUrl: 'https://example.com/qr.png' } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.paymentConfig.upiQrImageUrl, 'https://example.com/qr.png');
  });

  test('paymentConfig arbitrary keys are filtered', async () => {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { paymentConfig: { upiId: 'cafe@okhdfc', activeGateway: 'razorpay', malicious: 'x' } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.paymentConfig.upiId, 'cafe@okhdfc');
    assert.equal(fresh.paymentConfig.malicious, undefined);
  });

  test('discount maxAmount is optional', async () => {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { settings: { discounts: [{ name: 'Flat 50', type: 'flat', value: 50 }] } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.settings.discounts.length, 1);
    assert.equal(fresh.settings.discounts[0].name, 'Flat 50');
    assert.equal(fresh.settings.discounts[0].maxAmount, undefined);
  });
});
