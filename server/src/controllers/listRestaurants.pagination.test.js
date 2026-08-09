import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('listRestaurants pagination', () => {
  let mongoServer, app, Restaurant, supertest;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ default: supertest } = await import('supertest'));
    const { listRestaurants } = await import('./superadmin.controller.js');
    app = express();
    app.get('/restaurants', (req, res, next) => { req.user = { role: 'root' }; next(); }, listRestaurants);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    for (let i = 0; i < 12; i++) {
      await Restaurant.create({
        name: `Store ${String(i).padStart(2, '0')}`,
        slug: `store-${i}-${Date.now()}`,
        orderType: 'delivery',
        owner: { name: 'O', email: `o${i}-${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
    }
  });

  test('returns the standard envelope', async () => {
    const res = await supertest(app).get('/restaurants').expect(200);
    assert.ok(Array.isArray(res.body.items));
    assert.equal(res.body.total, 12);
    assert.equal(res.body.page, 1);
    assert.equal(res.body.limit, 50);
  });

  test('honours page and limit', async () => {
    const res = await supertest(app).get('/restaurants?page=2&limit=5').expect(200);
    assert.equal(res.body.items.length, 5);
    assert.equal(res.body.total, 12);
    assert.equal(res.body.page, 2);
  });

  test('the last page returns the remainder', async () => {
    const res = await supertest(app).get('/restaurants?page=3&limit=5').expect(200);
    assert.equal(res.body.items.length, 2);
  });

  test('total reflects the filter, not the collection', async () => {
    const res = await supertest(app).get('/restaurants?search=Store%2001').expect(200);
    assert.equal(res.body.total, 1);
  });
});
