// Three routers now share the /api/v1/cms prefix: the build runner's
// token-authed feed (/build), the CMS app's sign-in (/auth) and the editor API
// itself. This mounts them exactly as app.js does — KEEP THE ORDER IN SYNC
// WITH app.js — and proves none of them swallows another's paths.

import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('the /api/v1/cms mounts', () => {
  let mongoServer, app, signToken;
  const BUILD_TOKEN = 'test-build-token';

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.CMS_BUILD_TOKEN = BUILD_TOKEN;
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    ({ signToken } = await import('../services/auth.service.js'));
    // authenticate() re-reads Admin.isActive for admin tokens, so the token's admin must exist.
    await (await import('../models/Admin.js')).default.create({ _id: '000000000000000000000001', username: 'fixture', email: 'fixture@rb.com', displayName: 'Fixture', passwordHash: 'h', role: 'support' });
    const cmsBuildRouter = (await import('./cmsBuild.routes.js')).default;
    const cmsAuthRoutes = (await import('./cms.auth.routes.js')).default;
    const cmsRoutes = (await import('./cms.routes.js')).default;
    const authRoutes = (await import('./auth.routes.js')).default;
    app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/v1/auth', authRoutes);
    app.use('/api/v1/cms/build', cmsBuildRouter);
    app.use('/api/v1/cms/auth', cmsAuthRoutes);
    app.use('/api/v1/cms', cmsRoutes);
  });

  after(async () => {
    delete process.env.CMS_BUILD_TOKEN;
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  const writer = () => signToken({
    id: '000000000000000000000001', email: 'w@example.com',
    role: 'support', permissions: ['content'],
  }, '1h');

  test('the runner feed is still token-gated', async () => {
    await request(app).get('/api/v1/cms/build/pages').expect(401);
    await request(app).get('/api/v1/cms/build/pages').set('x-cms-build-token', BUILD_TOKEN).expect(200);
  });

  test('the editor build status lives at /builds/latest', async () => {
    const res = await request(app).get('/api/v1/cms/builds/latest')
      .set('Authorization', `Bearer ${writer()}`).expect(200);
    assert.ok('build' in res.body && 'preview' in res.body);
  });

  test('the editor build status needs a session', async () => {
    await request(app).get('/api/v1/cms/builds/latest').expect(401);
  });

  test('the old /build/latest name is gone, not answered by the runner router', async () => {
    await request(app).get('/api/v1/cms/build/latest')
      .set('Authorization', `Bearer ${writer()}`).expect(404);
  });

  test('the editor API answers at its new prefix', async () => {
    const res = await request(app).get('/api/v1/cms/pages')
      .set('Authorization', `Bearer ${writer()}`).expect(200);
    assert.ok(Array.isArray(res.body.pages));
  });

  // The two apps must not share a session: an SEO writer signed into the CMS
  // must not be signed into the platform dashboard, and the dashboard's
  // cookie must not open the editor API.
  test('a CMS session is not a dashboard session', async () => {
    await request(app).get('/api/v1/auth/me').set('Cookie', `rb_cms_auth=${writer()}`).expect(401);
  });

  test('a dashboard session does not open the editor API', async () => {
    await request(app).get('/api/v1/cms/pages').set('Cookie', `rb_auth=${writer()}`).expect(401);
  });

  test('the CMS session opens the editor API', async () => {
    await request(app).get('/api/v1/cms/pages').set('Cookie', `rb_cms_auth=${writer()}`).expect(200);
  });

  test('an admin without a website permission is refused', async () => {
    const token = signToken({
      id: '000000000000000000000001', role: 'support', permissions: ['dashboard'],
    }, '1h');
    await request(app).get('/api/v1/cms/pages').set('Authorization', `Bearer ${token}`).expect(403);
  });
});
