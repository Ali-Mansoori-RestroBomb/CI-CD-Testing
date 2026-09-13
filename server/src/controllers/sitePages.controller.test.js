// Status codes and payload shape. The rules themselves are covered in
// sitePage.service.test.js.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('sitePages.controller', () => {
  let mongoServer, SitePage, ctrl;
  const editor = { id: new mongoose.Types.ObjectId().toString(), role: 'root', permissions: [] };
  const writer = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content'] };

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SitePage = (await import('../models/SitePage.js')).default;
    ctrl = await import('./sitePages.controller.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await SitePage.deleteMany({});
  });

  function fakeRes() {
    return {
      _status: 200, _body: undefined,
      status(s) { this._status = s; return this; },
      json(b) { this._body = b; return this; },
    };
  }
  const noNext = (err) => { throw err; };

  async function faqId() {
    return pageIdFor('/faq');
  }

  async function pageIdFor(route) {
    const res = fakeRes();
    await ctrl.listPages({ user: writer }, res, noNext);
    return res._body.pages.find((p) => p.route === route)._id;
  }

  test('GET /pages lists every registry page with its source and wave', async () => {
    const res = fakeRes();
    await ctrl.listPages({ user: writer }, res, noNext);
    assert.equal(res._body.pages.length, 21);
    const faq = res._body.pages.find((p) => p.route === '/faq');
    assert.equal(faq.contentSource, 'cms');
    assert.equal(faq.wave, 1);
    assert.equal(faq.hasLiveSeo, false);
    assert.equal(res._body.viewer.canPublish, false);
  });

  test('GET /pages/:id returns the page, its registry entry and the viewer', async () => {
    const id = await faqId();
    const res = fakeRes();
    await ctrl.getPage({ params: { id }, user: editor }, res, noNext);
    assert.equal(res._body.page.route, '/faq');
    assert.equal(res._body.entry.schemaKey, 'faq');
    assert.equal(res._body.viewer.canPublish, true);
  });

  test('PATCH draft returns the page and advice', async () => {
    const id = await faqId();
    const res = fakeRes();
    await ctrl.updateDraft({ params: { id }, body: { seo: { metaTitle: 'FAQ | RestroBomb' }, draftRevision: 0 }, user: writer }, res, noNext);
    assert.equal(res._status, 200);
    assert.equal(res._body.page.draftStatus, 'draft');
    assert.equal(res._body.advice.errors[0].rule, 'brand_repeated');
  });

  test('a stale revision is a 409', async () => {
    const id = await faqId();
    await ctrl.updateDraft({ params: { id }, body: { seo: {}, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    const res = fakeRes();
    await ctrl.updateDraft({ params: { id }, body: { seo: {}, draftRevision: 0 }, user: writer }, res, noNext);
    assert.equal(res._status, 409);
    assert.match(res._body.error, /someone else/i);
  });

  test('a malformed payload is a 400 carrying violations', async () => {
    const id = await faqId();
    const res = fakeRes();
    await ctrl.updateDraft({ params: { id }, body: { seo: { noindex: 'yes' }, draftRevision: 0 }, user: writer }, res, noNext);
    assert.equal(res._status, 400);
    assert.equal(res._body.violations[0].field, 'noindex');
  });

  test('a non-string note is a 400 and nothing is saved; a long note is trimmed and capped at 500', async () => {
    const SitePageRevision = (await import('../models/SitePageRevision.js')).default;
    const id = await faqId();
    for (const note of [{ text: 'x' }, 42, ['a']]) {
      const res = fakeRes();
      await ctrl.updateDraft({ params: { id }, body: { seo: {}, draftRevision: 0, note }, user: writer }, res, noNext);
      assert.equal(res._status, 400, JSON.stringify(note));
      assert.match(res._body.error, /note/i);
    }
    assert.equal((await SitePage.findById(id).lean()).draftRevision, 0, 'the page was not touched');

    const res = fakeRes();
    await ctrl.updateDraft({ params: { id }, body: { seo: {}, draftRevision: 0, note: `  ${'n'.repeat(600)}  ` }, user: writer }, res, noNext);
    assert.equal(res._status, 200);
    const [rev] = await SitePageRevision.find({ pageId: id }).lean();
    assert.equal(rev.note, 'n'.repeat(500));
  });

  test('approving a policy-breaking draft is a 422 carrying violations', async () => {
    const id = await faqId();
    await ctrl.updateDraft({ params: { id }, body: { seo: { canonical: 'https://evil.com/' }, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    await ctrl.transitionPage({ params: { id }, body: { action: 'submit' }, user: writer }, fakeRes(), noNext);
    const res = fakeRes();
    await ctrl.transitionPage({ params: { id }, body: { action: 'approve', draftRevision: 2 }, user: editor }, res, noNext);
    assert.equal(res._status, 422);
    assert.equal(res._body.violations[0].rule, 'canonical_off_domain');
  });

  test('a writer approving is a 403', async () => {
    const id = await faqId();
    await ctrl.updateDraft({ params: { id }, body: { seo: {}, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    await ctrl.transitionPage({ params: { id }, body: { action: 'submit' }, user: writer }, fakeRes(), noNext);
    const res = fakeRes();
    await ctrl.transitionPage({ params: { id }, body: { action: 'approve' }, user: writer }, res, noNext);
    assert.equal(res._status, 403);
  });

  test('transition passes draftRevision through: stale is a 409, missing on approve is a 400, current applies', async () => {
    const id = await faqId();
    await ctrl.updateDraft({ params: { id }, body: { seo: { metaTitle: 'Reviewed' }, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    await ctrl.transitionPage({ params: { id }, body: { action: 'submit' }, user: writer }, fakeRes(), noNext);

    const missing = fakeRes();
    await ctrl.transitionPage({ params: { id }, body: { action: 'approve' }, user: editor }, missing, noNext);
    assert.equal(missing._status, 400);
    assert.match(missing._body.error, /draftRevision/);

    const stale = fakeRes();
    await ctrl.transitionPage({ params: { id }, body: { action: 'approve', draftRevision: 1 }, user: editor }, stale, noNext);
    assert.equal(stale._status, 409);

    const ok = fakeRes();
    await ctrl.transitionPage({ params: { id }, body: { action: 'approve', draftRevision: 2 }, user: editor }, ok, noNext);
    assert.equal(ok._status, 200);
    assert.equal(ok._body.page.live.seo.metaTitle, 'Reviewed');
  });

  test('an unknown id is a 404; a malformed id is a 404 too', async () => {
    for (const id of [new mongoose.Types.ObjectId().toString(), 'not-an-id']) {
      const res = fakeRes();
      await ctrl.getPage({ params: { id }, user: writer }, res, noNext);
      assert.equal(res._status, 404, id);
    }
  });

  test('GET /pages/:id carries the schema, the preview build and the preview address', async () => {
    const id = await faqId();
    const res = fakeRes();
    await ctrl.getPage({ params: { id }, user: writer }, res, noNext);
    assert.notEqual(res._body.schema, null);
    assert.equal(res._body.schema.key, 'faq');
    assert.ok(res._body.schema.fields.categories, 'faq schema should carry a categories field');
    assert.equal(res._body.previewBuild, null);
    assert.equal(res._body.previewUrl, 'https://preview.restrobomb.com/faq');
  });

  test('GET /pages/:id carries no schema for a route whose wave has not shipped one', async () => {
    const id = await pageIdFor('/roi-calculator');
    const res = fakeRes();
    await ctrl.getPage({ params: { id }, user: writer }, res, noNext);
    assert.equal(res._body.schema, null);
    assert.equal(res._body.previewBuild, null);
    assert.equal(res._body.previewUrl, 'https://preview.restrobomb.com/roi-calculator');
  });

  test('WEBSITE_PREVIEW_URL moves the preview address', async () => {
    process.env.WEBSITE_PREVIEW_URL = 'https://staging.example.com/';
    try {
      const id = await faqId();
      const res = fakeRes();
      await ctrl.getPage({ params: { id }, user: writer }, res, noNext);
      assert.equal(res._body.previewUrl, 'https://staging.example.com/faq');
    } finally {
      delete process.env.WEBSITE_PREVIEW_URL;
    }
  });

  test('POST /pages/:id/preview needs a draft, then queues a preview build', async () => {
    const id = await faqId();
    const refused = fakeRes();
    await ctrl.requestPreview({ params: { id }, user: writer }, refused, noNext);
    assert.equal(refused._status, 400);

    await ctrl.updateDraft({ params: { id }, body: { seo: { metaTitle: 'Questions' }, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    const res = fakeRes();
    await ctrl.requestPreview({ params: { id }, user: writer }, res, noNext);
    assert.equal(res._status, 200);
    assert.equal(res._body.build.kind, 'preview');
    assert.equal(String(res._body.page.previewBuildId), String(res._body.build._id));

    const detail = fakeRes();
    await ctrl.getPage({ params: { id }, user: writer }, detail, noNext);
    assert.equal(String(detail._body.previewBuild._id), String(res._body.build._id));
  });

  test('POST /pages/:id/preview with a malformed id is a 404', async () => {
    const res = fakeRes();
    await ctrl.requestPreview({ params: { id: 'nope' }, user: writer }, res, noNext);
    assert.equal(res._status, 404);
  });

  test('GET /pages reports SEO and content states separately', async () => {
    const id = await faqId();
    await SitePage.updateOne({ _id: id }, {
      $set: {
        live: { seo: { metaTitle: 'Live' }, content: { hero: { title: 'Same' } }, schemaVersion: 1 },
        draft: { seo: { metaTitle: 'Changed' }, content: { hero: { title: 'Same' } }, schemaVersion: 1 },
        draftStatus: 'in_review',
      },
    });
    const res = fakeRes();
    await ctrl.listPages({ user: writer }, res, noNext);
    const faq = res._body.pages.find((p) => p.route === '/faq');
    assert.equal(faq.seoState, 'in_review');
    assert.equal(faq.contentState, 'live');
    const pricing = res._body.pages.find((p) => p.route === '/pricing');
    assert.equal(pricing.seoState, 'live');
    assert.equal(pricing.contentState, 'live');
  });

  test('a draft with no content change (draft.content: null) reports contentState live even before the wave is seeded', async () => {
    const id = await faqId();
    await SitePage.updateOne({ _id: id }, {
      $set: {
        live: { seo: { metaTitle: 'Live' }, content: { hero: { title: 'Same' } }, schemaVersion: 1 },
        draft: { seo: { metaTitle: 'Changed' }, content: null, schemaVersion: 1 },
        draftStatus: 'in_review',
      },
    });
    const res = fakeRes();
    await ctrl.listPages({ user: writer }, res, noNext);
    const faq = res._body.pages.find((p) => p.route === '/faq');
    assert.equal(faq.seoState, 'in_review');
    assert.equal(faq.contentState, 'live');
  });
});
