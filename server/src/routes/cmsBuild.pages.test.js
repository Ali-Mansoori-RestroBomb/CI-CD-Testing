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

  test('preview mode serves each page\'s draft where there is one, else live', async () => {
    await SitePage.create({
      route: '/faq', schemaKey: 'faq', order: 1,
      live: { seo: { metaTitle: 'Live title' }, content: null, schemaVersion: 0 },
      draft: { seo: { metaTitle: 'Draft title' }, content: { hero: { title: 'Draft copy' } }, schemaVersion: 1 },
      draftStatus: 'in_review',
    });
    await SitePage.create({
      route: '/glossary', schemaKey: 'glossary', order: 2,
      live: { seo: { metaTitle: 'Glossary live' }, content: null, schemaVersion: 0 },
      draft: null,
    });
    const res = await request(app).get('/api/v1/cms/build/pages?mode=preview').set('x-cms-build-token', TOKEN).expect(200);
    const [faq, glossary] = res.body.pages;
    assert.equal(faq.seo.metaTitle, 'Draft title');
    assert.deepEqual(faq.content, { hero: { title: 'Draft copy' } });
    assert.equal(faq.schemaVersion, 1);
    assert.equal(glossary.seo.metaTitle, 'Glossary live');
  });

  test('preview mode sends live as the fallback for a page whose draft it used, and only then', async () => {
    const live = { seo: { metaTitle: 'Live title' }, content: { hero: { title: 'Live copy' } }, schemaVersion: 1 };
    await SitePage.create({
      route: '/faq', schemaKey: 'faq', order: 1, live,
      draft: { seo: { metaTitle: 'Draft title' }, content: { hero: { title: '' } }, schemaVersion: 1 },
      draftStatus: 'draft',
    });
    await SitePage.create({
      route: '/glossary', schemaKey: 'glossary', order: 2,
      live: { seo: { metaTitle: 'Glossary live' }, content: null, schemaVersion: 0 },
      draft: null,
    });

    const preview = await request(app).get('/api/v1/cms/build/pages?mode=preview').set('x-cms-build-token', TOKEN).expect(200);
    const [faq, glossary] = preview.body.pages;
    assert.deepEqual(faq.content, { hero: { title: '' } }, 'the draft is what the preview tries first');
    assert.deepEqual(faq.fallback, live);
    assert.equal(Object.hasOwn(glossary, 'fallback'), false, 'no draft used, no fallback');

    const liveFeed = await request(app).get('/api/v1/cms/build/pages').set('x-cms-build-token', TOKEN).expect(200);
    for (const p of liveFeed.body.pages) assert.equal(Object.hasOwn(p, 'fallback'), false, `${p.route} in live mode`);
  });

  test('in preview, a draft with no content change shows the live content', async () => {
    // An SEO draft copied from live before the page's wave seeded it.
    const live = { seo: null, content: { hero: { title: 'Seeded copy' } }, schemaVersion: 1 };
    await SitePage.create({
      route: '/faq', schemaKey: 'faq', live,
      draft: { seo: { metaTitle: 'Draft title' }, content: null, schemaVersion: 0 },
      draftStatus: 'in_review',
    });
    const res = await request(app).get('/api/v1/cms/build/pages?mode=preview').set('x-cms-build-token', TOKEN).expect(200);
    const [faq] = res.body.pages;
    assert.equal(faq.seo.metaTitle, 'Draft title');
    assert.deepEqual(faq.content, live.content);
    assert.equal(faq.schemaVersion, 1);
  });

  test('an unknown mode is refused, so a typo can never build the wrong site', async () => {
    await request(app).get('/api/v1/cms/build/pages?mode=draft').set('x-cms-build-token', TOKEN).expect(400);
    await request(app).get('/api/v1/cms/build/pages?mode=live').set('x-cms-build-token', TOKEN).expect(200);
  });
});
