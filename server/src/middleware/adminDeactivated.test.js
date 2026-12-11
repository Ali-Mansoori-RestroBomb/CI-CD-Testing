import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

// Admin tokens have no Session row, so authenticate() re-reads Admin.isActive on every
// admin request: deactivation must lock the account out at once, not at token expiry.
describe('deactivated admins are refused on their next request', () => {
  let mongoServer, app, supertest, signToken, Admin;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    ({ default: supertest } = await import('supertest'));
    ({ signToken } = await import('../services/auth.service.js'));
    Admin = (await import('../models/Admin.js')).default;
    const { requirePermission } = await import('./auth.middleware.js');
    app = express();
    app.use(cookieParser());
    app.get('/gated', ...requirePermission('support_queue'), (_req, res) => res.json({ ok: true }));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  const mk = (extra = {}) => Admin.create({ username: `a${Math.random()}`, email: `${Math.random()}@rb.com`, displayName: 'A', passwordHash: 'h', role: 'support', permissions: ['support_queue'], ...extra });
  const tok = (admin, id = String(admin._id)) => signToken({ id, role: 'support', permissions: ['support_queue'] });

  test('active admin passes; the same token is refused (and the cookie cleared) once deactivated', async () => {
    const admin = await mk();
    const token = tok(admin);
    await supertest(app).get('/gated').set('Cookie', `rb_auth=${token}`).expect(200);
    await Admin.updateOne({ _id: admin._id }, { $set: { isActive: false } });
    const r = await supertest(app).get('/gated').set('Cookie', `rb_auth=${token}`).expect(401);
    assert.equal(r.body.error, 'Account deactivated');
    assert.ok(String(r.headers['set-cookie'] || '').includes('rb_auth=;'), 'session cookie cleared');
    await supertest(app).get('/gated').set('Authorization', `Bearer ${token}`).expect(401);
  });

  test('a token for an admin that no longer exists, or a non-ObjectId id, is refused', async () => {
    await supertest(app).get('/gated').set('Authorization', `Bearer ${tok(null, String(new mongoose.Types.ObjectId()))}`).expect(401);
    await supertest(app).get('/gated').set('Authorization', `Bearer ${tok(null, 'not-an-id')}`).expect(401);
  });
});
