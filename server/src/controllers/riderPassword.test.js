import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('rider password: create/update persist hash, then login works', () => {
  let mongoServer, app, Rider;

  before(async () => {
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Rider = (await import('../models/Rider.js')).default;
    const { createRider, updateRider } = await import('./rider.controller.js');
    const { riderLogin } = await import('./riderAuth.controller.js');
    app = express();
    app.use(express.json());
    const asOwner = (req, _res, next) => { req.user = { id: 'o', role: 'owner', restaurantId: req.params.restaurantId }; next(); };
    app.post('/r/:restaurantId/riders', asOwner, createRider);
    app.patch('/r/:restaurantId/riders/:riderId', asOwner, updateRider);
    app.post('/rider/login', riderLogin);
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Rider.deleteMany({}); });

  const rid = new mongoose.Types.ObjectId().toString();

  test('createRider with password → hash persists → login succeeds', async () => {
    const { default: supertest } = await import('supertest');
    const create = await supertest(app).post(`/r/${rid}/riders`).send({ name: 'Test Rider', phone: '7977038084', password: 'secret123' });
    assert.equal(create.status, 201, `create: ${create.status} ${JSON.stringify(create.body)}`);
    assert.equal(create.body.passwordHash, undefined, 'response must NOT leak passwordHash');

    const saved = await Rider.findOne({ phone: '7977038084' }).lean();
    assert.ok(saved.passwordHash, 'passwordHash must be persisted on create');

    const login = await supertest(app).post('/rider/login').send({ phone: '7977038084', password: 'secret123' });
    assert.equal(login.status, 200, `login: ${login.status} ${JSON.stringify(login.body)}`);
  });

  test('updateRider sets password on a rider created without one → login then works', async () => {
    const { default: supertest } = await import('supertest');
    const r = await Rider.create({ restaurantId: rid, name: 'No Pass', phone: '9000000009', isActive: true });

    // login blocked before password set
    const before = await supertest(app).post('/rider/login').send({ phone: '9000000009', password: 'later123' });
    assert.equal(before.status, 401, 'login should be blocked with no password');

    const upd = await supertest(app).patch(`/r/${rid}/riders/${r._id}`).send({ password: 'later123' });
    assert.equal(upd.status, 200, `update: ${upd.status} ${JSON.stringify(upd.body)}`);

    const saved = await Rider.findById(r._id).lean();
    assert.ok(saved.passwordHash, 'passwordHash must persist after update');

    const login = await supertest(app).post('/rider/login').send({ phone: '9000000009', password: 'later123' });
    assert.equal(login.status, 200, `login: ${login.status} ${JSON.stringify(login.body)}`);
  });

  test('same phone at two restaurants: login matches the rider whose password is correct', async () => {
    const { default: supertest } = await import('supertest');
    const rA = new mongoose.Types.ObjectId().toString();
    const rB = new mongoose.Types.ObjectId().toString();
    // Restaurant A rider: same phone, NO password (older doc — would be found first by findOne).
    await Rider.create({ restaurantId: rA, name: 'Old Rider', phone: '7977038084', isActive: true });
    // Restaurant B rider: same phone, WITH password.
    await supertest(app).post(`/r/${rB}/riders`).send({ name: 'Real Rider', phone: '7977038084', password: '123456789' });

    const login = await supertest(app).post('/rider/login').send({ phone: '7977038084', password: '123456789' });
    assert.equal(login.status, 200, `login: ${login.status} ${JSON.stringify(login.body)}`);
    assert.equal(login.body.rider.restaurantId, rB, 'must log into the restaurant whose password matched');

    // Wrong password against neither → 401 invalid (not a 500 / not "not enabled").
    const bad = await supertest(app).post('/rider/login').send({ phone: '7977038084', password: 'nope' });
    assert.equal(bad.status, 401);
  });

  test('updateRider name-only must NOT wipe an existing passwordHash', async () => {
    const { default: supertest } = await import('supertest');
    await supertest(app).post(`/r/${rid}/riders`).send({ name: 'Keep Pass', phone: '9111111111', password: 'keep123' });
    const r = await Rider.findOne({ phone: '9111111111' }).lean();

    const upd = await supertest(app).patch(`/r/${rid}/riders/${r._id}`).send({ name: 'Renamed' });
    assert.equal(upd.status, 200);
    const saved = await Rider.findById(r._id).lean();
    assert.equal(saved.name, 'Renamed');
    assert.ok(saved.passwordHash, 'name-only update must preserve passwordHash');
  });
});
