import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import express from 'express';
import supertest from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('getPublicMenu menuPending', () => {
  let mongoServer, Restaurant, MenuItem, app;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    const { getPublicMenu } = await import('./public.controller.js');
    app = express();
    app.get('/menu/:restaurantId', getPublicMenu);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('menuPending true with zero items, false after one item', async () => {
    const r = await Restaurant.create({ name: 'R', slug: 'r', owner: { name: 'o', phone: '9876543210', passwordHash: 'h' }, plan: { tier: 'starter' } });
    let res = await supertest(app).get(`/menu/${r._id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.menuPending, true);
    assert.deepEqual(res.body.items, []);
    await MenuItem.create({ restaurantId: r._id, name: 'Dal', price: 100, category: 'Mains' });
    res = await supertest(app).get(`/menu/${r._id}`);
    assert.equal(res.body.menuPending, false);
  });
});
