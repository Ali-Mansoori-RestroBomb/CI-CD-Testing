// Controller-level tests with fake req/res, matching the style of
// dynoToken.middleware.test.js. The service is already covered; what is under
// test here is status codes and payload shape.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('cms.controller', () => {
  let mongoServer, BlogPost, SiteBuild, ctrl, svc;

  const editor = { id: new mongoose.Types.ObjectId().toString(), role: 'root', permissions: [] };
  const writer = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content'] };

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    BlogPost = (await import('../models/BlogPost.js')).default;
    SiteBuild = (await import('../models/SiteBuild.js')).default;
    ctrl = await import('./cms.controller.js');
    svc = await import('../services/blogPost.service.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await BlogPost.deleteMany({});
    await SiteBuild.deleteMany({});
  });

  function fakeRes() {
    return {
      _status: 200, _body: undefined,
      status(s) { this._status = s; return this; },
      json(b) { this._body = b; return this; },
    };
  }
  /** Collect whatever the controller passes to next(), if anything. */
  function collector() {
    const errors = [];
    return { next: (e) => errors.push(e), errors };
  }

  function goodData(overrides = {}) {
    return {
      title: 'How To Reduce Wrong Orders',
      metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods',
      metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
      body: 'Some words about orders.',
      category: 'Operations',
      date: '2026-03-10',
      ...overrides,
    };
  }

  test('POST /posts creates and returns 201', async () => {
    const res = fakeRes();
    const { next } = collector();
    await ctrl.createPost({ body: goodData(), user: writer }, res, next);
    assert.equal(res._status, 201);
    assert.equal(res._body.post.slug, 'how-to-reduce-wrong-orders');
  });

  test('GET /posts returns posts without their bodies', async () => {
    // The list screen shows twenty rows; shipping twenty MDX bodies to render
    // a table of titles is waste.
    await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.listPosts({ query: {}, user: writer }, res, next);
    assert.equal(res._body.posts.length, 1);
    assert.equal(res._body.posts[0].body, undefined);
    assert.equal(res._body.posts[0].title, 'How To Reduce Wrong Orders');
  });

  test('GET /posts/:id returns the full post including body', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.getPost({ params: { id: post._id.toString() }, user: writer }, res, next);
    assert.equal(res._body.post.body, 'Some words about orders.');
  });

  test('GET /posts/:id on a missing post is 404 with the standard error shape', async () => {
    const res = fakeRes();
    const { next } = collector();
    await ctrl.getPost({ params: { id: new mongoose.Types.ObjectId().toString() }, user: writer }, res, next);
    assert.equal(res._status, 404);
    assert.deepEqual(Object.keys(res._body), ['error']);
  });

  test('a policy failure is 422 and returns the violations', async () => {
    const post = await svc.createPost({
      data: goodData({ title: 'Beating Petpooja', metaTitle: 'Beating Petpooja | RestroBomb' }),
      actor: editor,
    });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'published' }, user: editor },
      res, next
    );

    assert.equal(res._status, 422);
    assert.match(res._body.error, /policy/i);
    assert.ok(res._body.violations.some((v) => v.rule === 'competitor_named'));
  });

  test('publishing enqueues exactly one build', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'published' }, user: editor },
      res, next
    );

    assert.equal(res._status, 200);
    assert.equal(res._body.post.status, 'published');
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
  });

  test('UNPUBLISHING also enqueues a build', async () => {
    // A post is not off the site until the rebuild that removes it has shipped.
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    await SiteBuild.deleteMany({});

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'draft' }, user: editor },
      res, next
    );
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
  });

  test('rejecting a submission (in_review → draft) does NOT enqueue a build', async () => {
    // The post was never live. Rejecting it is not an unpublish and must not
    // spend a full site rebuild.
    const post = await svc.createPost({ data: goodData(), actor: writer });
    await svc.transition({ postId: post._id, to: 'in_review', actor: writer });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'draft' }, user: editor },
      res, next
    );
    assert.equal(res._status, 200);
    assert.equal(res._body.post.status, 'draft');
    assert.equal(await SiteBuild.countDocuments({}), 0);
  });

  test('submitting for review does NOT enqueue a live build', async () => {
    // It queues a preview build instead — see "submitting a post for review
    // queues a preview build, not a live one" below.
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'in_review' }, user: writer },
      res, next
    );
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);
  });

  test('a writer publishing is 403, not 500', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    await svc.transition({ postId: post._id, to: 'in_review', actor: writer });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'published' }, user: writer },
      res, next
    );
    assert.equal(res._status, 403);
  });

  test('an unknown target status is 400', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'deleted' }, user: editor },
      res, next
    );
    assert.equal(res._status, 400);
  });

  test('GET /build/latest reports the newest build', async () => {
    const res = fakeRes();
    const { next } = collector();
    await ctrl.getLatestBuild({ user: editor }, res, next);
    assert.equal(res._body.build, null, 'no builds yet reads as null, not an error');
  });

  // Fix round 1 / Fix A: a save to a live post ships now, not on the next
  // unrelated publish.
  test("an editor's PATCH to a published post enqueues exactly one build", async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    await SiteBuild.deleteMany({});

    const res = fakeRes();
    const { next } = collector();
    await ctrl.updatePost(
      { params: { id: post._id.toString() }, body: { title: 'Fixed a typo live' }, user: editor },
      res, next
    );

    assert.equal(res._status, 200);
    assert.equal(res._body.post.status, 'published');
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
    assert.ok(res._body.build, 'the enqueued build is returned in the response');
  });

  test("an editor's PATCH to a draft enqueues no build", async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.updatePost(
      { params: { id: post._id.toString() }, body: { title: 'Still just a draft' }, user: editor },
      res, next
    );

    assert.equal(res._status, 200);
    assert.equal(await SiteBuild.countDocuments({}), 0);
    assert.equal(res._body.build, null);
  });

  test("a writer's PATCH to a published post is 403 and enqueues no build", async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    await SiteBuild.deleteMany({});

    const res = fakeRes();
    const { next } = collector();
    await ctrl.updatePost(
      { params: { id: post._id.toString() }, body: { title: 'Sneaked in' }, user: writer },
      res, next
    );

    assert.equal(res._status, 403);
    assert.equal(await SiteBuild.countDocuments({}), 0);
  });

  // Fix round 2 / Fix D: a violating edit to a live post is refused before
  // it ships, not merely reported.
  test("an editor's violating update to a live post is 422 with violations, and enqueues NO build", async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    await SiteBuild.deleteMany({});

    const res = fakeRes();
    const { next } = collector();
    await ctrl.updatePost(
      { params: { id: post._id.toString() }, body: { metaTitle: 'Beating Petpooja Once And For All' }, user: editor },
      res, next
    );

    assert.equal(res._status, 422);
    assert.ok(res._body.violations.some((v) => v.rule === 'competitor_named'));
    assert.equal(await SiteBuild.countDocuments({}), 0);
  });

  test("an editor's revision restore on a published post also enqueues a build", async () => {
    const post = await svc.createPost({ data: goodData({ title: 'Original' }), actor: editor });
    await svc.savePost({ postId: post._id, data: { title: 'Changed' }, actor: editor });
    const revisions = await svc.listRevisions(post._id);
    const original = revisions[revisions.length - 1];
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    await SiteBuild.deleteMany({});

    const res = fakeRes();
    const { next } = collector();
    await ctrl.restoreRevision(
      { params: { id: post._id.toString(), revisionId: original._id.toString() }, user: editor },
      res, next
    );

    assert.equal(res._status, 200);
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
  });

  // Fix round 1 / Fix A: Draft with AI is an action on a new post. The check
  // happens before draftPost is ever called, so these never reach the model
  // — client.messages.create is unreachable from this code path, not merely
  // unobserved.
  test('draftWithAi on a published post is 409', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.draftWithAi({ params: { id: post._id.toString() }, body: {}, user: editor }, res, next);
    assert.equal(res._status, 409);
  });

  test('draftWithAi on an in_review post is 409', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    await svc.transition({ postId: post._id, to: 'in_review', actor: writer });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.draftWithAi({ params: { id: post._id.toString() }, body: {}, user: writer }, res, next);
    assert.equal(res._status, 409);
  });

  test('GET /posts/:id tells a writer they cannot publish', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.getPost({ params: { id: post._id.toString() }, user: writer }, res, next);
    assert.equal(res._body.viewer.canPublish, false);
  });

  test('GET /posts/:id tells root they can publish', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.getPost({ params: { id: post._id.toString() }, user: editor }, res, next);
    assert.equal(res._body.viewer.canPublish, true);
  });

  test('GET /posts tells a writer they cannot publish', async () => {
    await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.listPosts({ query: {}, user: writer }, res, next);
    assert.equal(res._body.viewer.canPublish, false);
  });

  // ── Final review I3: the flag reaches whoever opens the post next ──────
  test('GET /posts/:id and GET /posts report aiDrafted from another session, and it clears on publish', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    // "Session A": the writer clicks Draft with AI.
    await svc.savePost({ postId: post._id, data: {}, actor: writer, note: 'AI draft', aiGenerated: true });
    await svc.transition({ postId: post._id, to: 'in_review', actor: writer });

    // "Session B": the editor opens the post fresh.
    let res = fakeRes();
    await ctrl.getPost({ params: { id: post._id.toString() }, user: editor }, res, collector().next);
    assert.equal(res._body.post.aiDrafted, true);

    res = fakeRes();
    await ctrl.listPosts({ query: {}, user: editor }, res, collector().next);
    assert.equal(res._body.posts[0].aiDrafted, true);

    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'published' }, user: editor },
      fakeRes(), collector().next
    );
    res = fakeRes();
    await ctrl.getPost({ params: { id: post._id.toString() }, user: editor }, res, collector().next);
    assert.equal(res._body.post.aiDrafted, false);
  });

  test('GET /posts?status=in_review lists only the review queue', async () => {
    const queued = await svc.createPost({ data: goodData({ title: 'Waiting For Review' }), actor: writer });
    await svc.transition({ postId: queued._id, to: 'in_review', actor: writer });
    await svc.createPost({ data: goodData({ title: 'Still A Draft' }), actor: writer });

    const res = fakeRes();
    await ctrl.listPosts({ query: { status: 'in_review' }, user: editor }, res, collector().next);
    assert.deepEqual(res._body.posts.map((p) => p.title), ['Waiting For Review']);
  });

  test('GET /posts with a status outside the three is 400, and an operator object never reaches the query', async () => {
    await svc.createPost({ data: goodData(), actor: writer });
    for (const status of ['archived', { $ne: 'draft' }, ['draft', 'published']]) {
      const res = fakeRes();
      const { next, errors } = collector();
      await ctrl.listPosts({ query: { status }, user: editor }, res, next);
      assert.equal(res._status, 400, `status=${JSON.stringify(status)} should be refused`);
      assert.deepEqual(Object.keys(res._body), ['error']);
      assert.equal(errors.length, 0);
    }
  });

  test('GET /posts tells root they can publish', async () => {
    await svc.createPost({ data: goodData(), actor: editor });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.listPosts({ query: {}, user: editor }, res, next);
    assert.equal(res._body.viewer.canPublish, true);
  });

  test('submitting a post for review queues a preview build, not a live one', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    await ctrl.transitionPost({ params: { id: String(post._id) }, body: { to: 'in_review' }, user: writer }, res, collector().next);
    assert.equal(res._status, 200);
    assert.equal(res._body.build.kind, 'preview');
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);
  });

  test('a post carries its address on the preview site', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    await ctrl.getPost({ params: { id: String(post._id) }, user: writer }, res, collector().next);
    assert.equal(res._body.previewUrl, `https://preview.restrobomb.com/blog/${post.slug}`);
  });

  test('the latest build is reported per kind, so a failed preview never reads as a failed site', async () => {
    const builds = await import('../services/siteBuild.service.js');
    await builds.enqueueBuild({ reason: 'live one' });
    await builds.enqueueBuild({ reason: 'preview one', kind: 'preview' });
    const res = fakeRes();
    await ctrl.getLatestBuild({ user: writer }, res, collector().next);
    assert.equal(res._body.build.reason, 'live one');
    assert.equal(res._body.preview.reason, 'preview one');
  });
});
