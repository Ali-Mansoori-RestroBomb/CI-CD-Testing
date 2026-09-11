// The build feed is what the website renders. It must carry live values and
// never a draft — a draft on the live site is the one thing the review gate
// exists to prevent.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('GET /api/v1/cms/build/pages', () => {
  let mongoServer, SitePage, app;
  const TOKEN = 'test-build-token';

  before(async () => {
    process.env.CMS_BUILD_TOKEN = TOKEN;
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SitePage = (await import('../models/SitePage.js')).default;
    const router = (await import('./cmsBuild.routes.js')).default;
    app = express();
    app.use('/api/v1/cms/build', router);
  });

  after(async () => {
    delete process.env.CMS_BUILD_TOKEN;
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await SitePage.deleteMany({});
  });

  test('refuses a request without the token', async () => {
    await request(app).get('/api/v1/cms/build/pages').expect(401);
  });

  test('returns live SEO and never the draft', async () => {
    await SitePage.create({
      route: '/faq', schemaKey: 'faq',
      live: { seo: { metaTitle: 'Live title' }, content: null, schemaVersion: 0 },
      draft: { seo: { metaTitle: 'Draft title' }, content: null, schemaVersion: 0 },
      draftStatus: 'in_review',
    });
    const res = await request(app).get('/api/v1/cms/build/pages').set('x-cms-build-token', TOKEN).expect(200);
    assert.equal(res.body.pages.length, 1);
    const [faq] = res.body.pages;
    assert.deepEqual(Object.keys(faq).sort(), ['content', 'lastAppliedAt', 'route', 'schemaKey', 'schemaVersion', 'seo']);
    assert.equal(faq.seo.metaTitle, 'Live title');
    assert.ok(!JSON.stringify(res.body).includes('Draft title'));
  });

  test('an empty store is a valid, empty feed', async () => {
    const res = await request(app).get('/api/v1/cms/build/pages').set('x-cms-build-token', TOKEN).expect(200);
    assert.deepEqual(res.body, { pages: [] });
  });

  test('preview mode is not available yet', async () => {
    await request(app).get('/api/v1/cms/build/pages?mode=preview').set('x-cms-build-token', TOKEN).expect(400);
  });
});
