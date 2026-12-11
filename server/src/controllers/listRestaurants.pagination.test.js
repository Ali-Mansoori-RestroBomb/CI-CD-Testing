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

  test('healthRange total matches what pagination actually returns across pages', async () => {
    // Boundary probes: 39/40 is the red/yellow line, 69/70 is the yellow/green line.
    // The two explicit nulls (plus the 12 generic beforeEach restaurants, which default to
    // healthScore: null) must never appear in red/yellow/green.
    const scores = [10, 39, 40, 55, 69, 70, 95, null, null];
    for (const [i, healthScore] of scores.entries()) {
      await Restaurant.create({
        name: `Health ${i}`,
        slug: `health-${i}-${Date.now()}`,
        orderType: 'delivery',
        owner: { name: 'O', email: `h${i}-${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
        healthScore,
      });
    }

    const red = await supertest(app).get('/restaurants?healthRange=red').expect(200);
    assert.equal(red.body.total, 2); // 10, 39
    assert.ok(red.body.items.every((r) => r.healthScore != null && r.healthScore < 40));

    // Split the 3 yellow matches (40, 55, 69) across two pages of 2 — total must reflect
    // the full filtered count, not just what fits on page 1, and the pages together must
    // account for exactly `total` rows with no overlap or gap.
    const yellowPage1 = await supertest(app).get('/restaurants?healthRange=yellow&limit=2&page=1').expect(200);
    assert.equal(yellowPage1.body.total, 3);
    assert.equal(yellowPage1.body.items.length, 2);

    const yellowPage2 = await supertest(app).get('/restaurants?healthRange=yellow&limit=2&page=2').expect(200);
    assert.equal(yellowPage2.body.total, 3);
    assert.equal(yellowPage2.body.items.length, 1);

    const yellowScores = [...yellowPage1.body.items, ...yellowPage2.body.items]
      .map((r) => r.healthScore)
      .sort((a, b) => a - b);
    assert.deepEqual(yellowScores, [40, 55, 69]);

    const green = await supertest(app).get('/restaurants?healthRange=green').expect(200);
    assert.equal(green.body.total, 2); // 70, 95
    assert.ok(green.body.items.every((r) => r.healthScore >= 70));

    // Sanity: red + yellow + green (7) plus every null-healthScore restaurant (12 generic + 2
    // explicit) accounts for the full unfiltered collection.
    const all = await supertest(app).get('/restaurants').expect(200);
    assert.equal(all.body.total, 21);
  });
});
