import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('superadmin global search', () => {
  let mongoServer, app, Restaurant, supertest;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ default: supertest } = await import('supertest'));
    const { globalSearch } = await import('./superadminSearch.controller.js');
    app = express();
    app.get('/search/:role', (req, res, next) => {
      req.user = { role: req.params.role, permissions: req.query.perms ? req.query.perms.split(',') : [] };
      next();
    }, globalSearch);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    for (let i = 0; i < 8; i++) {
      await Restaurant.create({
        name: `Kebabji ${i}`, slug: `keb-${i}-${Date.now()}`, orderType: 'delivery',
        owner: { name: 'O', email: `k${i}-${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
    }
  });

  test('finds restaurants by name', async () => {
    const res = await supertest(app).get('/search/root?q=Kebabji').expect(200);
    assert.ok(res.body.restaurants.length > 0);
    assert.ok(res.body.restaurants[0].name.includes('Kebabji'));
  });

  test('caps each category at five results', async () => {
    const res = await supertest(app).get('/search/root?q=Kebabji').expect(200);
    assert.equal(res.body.restaurants.length, 5);
  });

  test('an empty query returns empty groups, not everything', async () => {
    const res = await supertest(app).get('/search/root?q=').expect(200);
    assert.deepEqual(res.body.restaurants, []);
  });

  test('treats regex metacharacters as literal text', async () => {
    const res = await supertest(app).get('/search/root?q=' + encodeURIComponent('Kebabji.*')).expect(200);
    assert.deepEqual(res.body.restaurants, []);
  });

  test('omits categories the caller lacks permission for', async () => {
    const res = await supertest(app).get('/search/sales?q=Kebabji&perms=restaurants').expect(200);
    assert.ok(Array.isArray(res.body.restaurants));
    assert.deepEqual(res.body.tickets, []);
  });
});
