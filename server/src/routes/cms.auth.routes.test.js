// The CMS app's own sign-in surface. The gate that matters most here is
// /password: before this router, a content-only admin had no route that would
// let them change their password, so a new SEO account could never get past
// mustChangePassword.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const PASSWORD = 'correct-horse-battery';

describe('/api/v1/cms/auth', () => {
  let mongoServer, Admin, app, hashPassword, signToken;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Admin = (await import('../models/Admin.js')).default;
    ({ hashPassword, signToken } = await import('../services/auth.service.js'));
    const router = (await import('./cms.auth.routes.js')).default;
    app = express();
    app.use(express.json());
    app.use('/api/v1/cms/auth', router);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Admin.deleteMany({});
  });

  async function makeAdmin(username, role, permissions) {
    return Admin.create({
      username, email: `${username}@example.com`, displayName: username,
      passwordHash: await hashPassword(PASSWORD), role, permissions, mustChangePassword: true,
    });
  }

  const tokenFor = (admin) => signToken({
    id: admin._id.toString(), email: admin.email, displayName: admin.displayName,
    role: admin.role, permissions: admin.permissions,
  }, '1h');

  test('login sets the session cookie for a website writer', async () => {
    await makeAdmin('writer', 'support', ['content']);
    const res = await request(app).post('/api/v1/cms/auth/login')
      .send({ username: 'writer', password: PASSWORD }).expect(200);
    assert.ok(String(res.headers['set-cookie']).includes('rb_auth='));
    assert.equal(res.body.mustChangePassword, true);
  });

  test('me returns the permissions the app gates on', async () => {
    const a = await makeAdmin('writer', 'support', ['content']);
    const res = await request(app).get('/api/v1/cms/auth/me')
      .set('Authorization', `Bearer ${tokenFor(a)}`).expect(200);
    assert.equal(res.body.user.role, 'support');
    assert.deepEqual(res.body.user.permissions, ['content']);
    assert.equal(res.body.user.displayName, 'writer');
  });

  test('me without a session is 401', async () => {
    await request(app).get('/api/v1/cms/auth/me').expect(401);
  });

  test('a content-only admin can change their own password', async () => {
    const a = await makeAdmin('writer', 'support', ['content']);
    await request(app).patch('/api/v1/cms/auth/password')
      .set('Authorization', `Bearer ${tokenFor(a)}`)
      .send({ currentPassword: PASSWORD, newPassword: 'a-brand-new-password' })
      .expect(200);
    const after = await Admin.findById(a._id).lean();
    assert.equal(after.mustChangePassword, false);
  });

  test('password refuses an admin holding neither website permission', async () => {
    const a = await makeAdmin('support', 'support', ['dashboard']);
    await request(app).patch('/api/v1/cms/auth/password')
      .set('Authorization', `Bearer ${tokenFor(a)}`)
      .send({ currentPassword: PASSWORD, newPassword: 'a-brand-new-password' })
      .expect(403);
  });

  test('password refuses a restaurant token outright', async () => {
    const token = signToken({ id: new mongoose.Types.ObjectId().toString(), role: 'owner', restaurantId: 'r1' }, '1h');
    await request(app).patch('/api/v1/cms/auth/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'x', newPassword: 'a-brand-new-password' })
      .expect((res) => assert.ok([401, 403].includes(res.status), `got ${res.status}`));
  });

  test('logout clears the cookie', async () => {
    const a = await makeAdmin('writer', 'support', ['content']);
    const res = await request(app).post('/api/v1/cms/auth/logout')
      .set('Authorization', `Bearer ${tokenFor(a)}`).expect(200);
    assert.ok(String(res.headers['set-cookie']).includes('rb_auth=;'));
  });
});
