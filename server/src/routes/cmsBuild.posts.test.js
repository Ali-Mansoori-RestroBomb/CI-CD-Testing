// The posts feed in both modes: the live site reads published posts; the
// preview site also reads posts waiting for review. Drafts reach neither.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('GET /api/v1/cms/build/posts', () => {
  let mongoServer, BlogPost, app;
  const TOKEN = 'test-build-token';

  before(async () => {
    process.env.CMS_BUILD_TOKEN = TOKEN;
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    BlogPost = (await import('../models/BlogPost.js')).default;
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
    await BlogPost.deleteMany({});
    for (const [slug, status] of [['live-post', 'published'], ['waiting-post', 'in_review'], ['draft-post', 'draft']]) {
      await BlogPost.create({ slug, title: slug, status, metaTitle: slug, metaDescription: 'd', body: 'Words.', date: '2026-01-01' });
    }
  });

  const slugs = (res) => res.body.posts.map((p) => p.slug).sort();

  test('live serves published posts only', async () => {
    const res = await request(app).get('/api/v1/cms/build/posts').set('x-cms-build-token', TOKEN).expect(200);
    assert.deepEqual(slugs(res), ['live-post']);
  });

  test('preview adds posts waiting for review, and never drafts', async () => {
    const res = await request(app).get('/api/v1/cms/build/posts?mode=preview').set('x-cms-build-token', TOKEN).expect(200);
    assert.deepEqual(slugs(res), ['live-post', 'waiting-post']);
    // The website's preview gate tells the two apart by status.
    assert.deepEqual(Object.fromEntries(res.body.posts.map((p) => [p.slug, p.status])), { 'live-post': 'published', 'waiting-post': 'in_review' });
  });

  test('an unknown mode is refused', async () => {
    await request(app).get('/api/v1/cms/build/posts?mode=all').set('x-cms-build-token', TOKEN).expect(400);
  });
});
