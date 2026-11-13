import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('requireRestaurantsOrCreator', () => {
  let mongoServer, Restaurant, check, supertest;
  const creator = new mongoose.Types.ObjectId().toString();
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ creatorCheck: check } = await import('./creatorOrPermission.js'));
    supertest = (await import('supertest')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  function appAs(user) {
    const app = express();
    app.use((req, _res, next) => { req.user = user; next(); });
    app.get('/r/:rid', check('rid'), (_req, res) => res.json({ ok: true }));
    return app;
  }

  test('creator with onboarding passes; other onboarding admin 403; restaurants passes; root passes', async () => {
    const r = await Restaurant.create({ name: 'R', slug: 'cr', owner: { name: 'o', phone: '9876543210', passwordHash: 'h' }, plan: { tier: 'starter' }, onboarding: { phase: 'menu', source: 'admin_quick', createdByAdmin: creator } });
    assert.equal((await supertest(appAs({ id: creator, role: 'sales', permissions: ['onboarding'] })).get(`/r/${r._id}`)).status, 200);
    assert.equal((await supertest(appAs({ id: new mongoose.Types.ObjectId().toString(), role: 'sales', permissions: ['onboarding'] })).get(`/r/${r._id}`)).status, 403);
    assert.equal((await supertest(appAs({ id: 'x', role: 'support', permissions: ['restaurants'] })).get(`/r/${r._id}`)).status, 200);
    assert.equal((await supertest(appAs({ id: 'x', role: 'root', permissions: [] })).get(`/r/${r._id}`)).status, 200);
  });
});
