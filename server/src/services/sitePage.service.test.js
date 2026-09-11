// The service is the only thing allowed to change a SitePage, so these tests
// are the contract: who may move a page's draft where, what reaches `live`,
// and what gets written down.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('sitePage.service', () => {
  let mongoServer, SitePage, SitePageRevision, SiteBuild, svc;

  const editor = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content', 'content_publish'] };
  const writer = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content'] };

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SitePage = (await import('../models/SitePage.js')).default;
    SitePageRevision = (await import('../models/SitePageRevision.js')).default;
    SiteBuild = (await import('../models/SiteBuild.js')).default;
    svc = await import('./sitePage.service.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await SitePage.deleteMany({});
    await SitePageRevision.deleteMany({});
    await SiteBuild.deleteMany({});
  });

  async function page(route = '/faq') {
    await svc.ensurePages();
    return SitePage.findOne({ route }).lean();
  }

  const GOOD = { metaTitle: 'Questions — Setup and Price', metaDescription: 'How long it takes to go live.' };

  test('ensurePages creates one document per registry route, idempotently', async () => {
    await svc.ensurePages();
    await svc.ensurePages();
    assert.equal(await SitePage.countDocuments({}), 21);
    const faq = await SitePage.findOne({ route: '/faq' }).lean();
    assert.equal(faq.draftStatus, 'none');
    assert.equal(faq.draftRevision, 0);
    assert.equal(faq.live.seo, null);
  });

  test('listing pages again does not rewrite them: updatedAt is unchanged', async () => {
    const stamps = async () => Object.fromEntries((await svc.listPages()).map((p) => [p.route, p.updatedAt?.toISOString()]));
    const first = await stamps();
    assert.ok(first['/faq'], 'a new page gets timestamps');
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(await stamps(), first);
  });

  test('listPages returns registry order with @shared first', async () => {
    const rows = await svc.listPages();
    assert.equal(rows[0].route, '@shared');
    assert.equal(rows[1].route, '/');
  });

  test('saving a draft never touches live, and writes one revision', async () => {
    const p = await page();
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    assert.equal(saved.draftStatus, 'draft');
    assert.equal(saved.draftRevision, 1);
    assert.equal(saved.draft.seo.metaTitle, GOOD.metaTitle);
    assert.equal(saved.live.seo, null);
    assert.equal(await SitePageRevision.countDocuments({ pageId: p._id, kind: 'save' }), 1);
  });

  test('a save against a stale draftRevision is refused with 409', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    await assert.rejects(
      () => svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: editor }),
      (err) => err.status === 409,
    );
  });

  test('a malformed SEO payload is a 400 with violations, and nothing is saved', async () => {
    const p = await page();
    await assert.rejects(
      () => svc.saveDraft({ pageId: p._id, seo: { noindex: 'yes' }, draftRevision: 0, actor: writer }),
      (err) => err.status === 400 && err.violations[0].field === 'noindex',
    );
    assert.equal((await SitePage.findById(p._id).lean()).draft, null);
  });

  test('policy problems do not block a draft save — they come back as advice', async () => {
    const p = await page();
    const { advice } = await svc.saveDraft({ pageId: p._id, seo: { metaTitle: 'FAQ | RestroBomb' }, draftRevision: 0, actor: writer });
    assert.equal(advice.errors[0].rule, 'brand_repeated');
  });

  test('content is not editable yet', async () => {
    const p = await page();
    await assert.rejects(
      () => svc.saveDraft({ pageId: p._id, content: { hero: {} }, draftRevision: 0, actor: writer }),
      (err) => err.status === 400,
    );
  });

  test('@shared has no SEO', async () => {
    const p = await page('@shared');
    await assert.rejects(
      () => svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer }),
      (err) => err.status === 400,
    );
  });

  test('a writer can submit and discard but cannot approve or reject', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    assert.equal(submitted.draftStatus, 'in_review');
    for (const action of ['approve', 'reject']) {
      await assert.rejects(() => svc.transitionPage({ pageId: p._id, action, actor: writer }), (err) => err.status === 403);
    }
    const { page: discarded } = await svc.transitionPage({ pageId: p._id, action: 'discard', actor: writer });
    assert.equal(discarded.draftStatus, 'none');
    assert.equal(discarded.draft, null);
  });

  test('approve applies the draft once, queues exactly one build, writes an apply revision', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    const { page: applied, build } = await svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: submitted.draftRevision, actor: editor });

    assert.equal(applied.live.seo.metaTitle, GOOD.metaTitle);
    assert.equal(applied.draft, null);
    assert.equal(applied.draftStatus, 'none');
    assert.ok(applied.lastAppliedAt);
    assert.equal(String(applied.lastAppliedBy), editor.id);
    assert.equal(build.status, 'pending');
    assert.equal(await SiteBuild.countDocuments({}), 1);
    assert.equal(await SitePageRevision.countDocuments({ pageId: p._id, kind: 'apply' }), 1);

    await assert.rejects(
      () => svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: applied.draftRevision, actor: editor }),
      (err) => err.status === 400,
    );
  });

  test('approve refuses a draft that breaks policy, and live is untouched', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: { canonical: 'https://evil.com/' }, draftRevision: 0, actor: writer });
    const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    await assert.rejects(
      () => svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: submitted.draftRevision, actor: editor }),
      (err) => err.name === 'PolicyError' && err.status === 422 && err.violations[0].rule === 'canonical_off_domain',
    );
    const after = await SitePage.findById(p._id).lean();
    assert.equal(after.live.seo, null);
    assert.equal(after.draftStatus, 'in_review');
    assert.equal(await SiteBuild.countDocuments({}), 0);
  });

  test('reject sends a submission back to draft', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    const { page: rejected } = await svc.transitionPage({ pageId: p._id, action: 'reject', draftRevision: submitted.draftRevision, actor: editor });
    assert.equal(rejected.draftStatus, 'draft');
    assert.equal(rejected.draft.seo.metaTitle, GOOD.metaTitle);
  });

  test('content resubmitted after the approver opened the page: approve with the old revision is 409, live untouched', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: seen } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });

    // The approver is looking at `seen`. Meanwhile the writer changes it and resubmits.
    const { page: resaved } = await svc.saveDraft({ pageId: p._id, seo: { metaTitle: 'Nobody reviewed this' }, draftRevision: seen.draftRevision, actor: writer });
    await svc.transitionPage({ pageId: p._id, action: 'submit', draftRevision: resaved.draftRevision, actor: writer });

    for (const action of ['approve', 'reject']) {
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action, draftRevision: seen.draftRevision, actor: editor }),
        (err) => err.status === 409 && /someone else/i.test(err.message),
        action,
      );
    }
    const after = await SitePage.findById(p._id).lean();
    assert.equal(after.live.seo, null);
    assert.equal(after.draftStatus, 'in_review');
    assert.equal(after.draft.seo.metaTitle, 'Nobody reviewed this');
    assert.equal(await SiteBuild.countDocuments({}), 0);
  });

  test('approve and reject need the draftRevision the approver saw; missing is a 400', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    for (const action of ['approve', 'reject']) {
      for (const draftRevision of [undefined, '2', null]) {
        await assert.rejects(
          () => svc.transitionPage({ pageId: p._id, action, draftRevision, actor: editor }),
          (err) => err.status === 400 && /draftRevision/.test(err.message),
          `${action} with ${draftRevision}`,
        );
      }
    }
    assert.equal((await SitePage.findById(p._id).lean()).draftStatus, 'in_review');
  });

  test('submit and discard take an optional draftRevision; a stale one is a 409', async () => {
    const p = await page();
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    await assert.rejects(
      () => svc.transitionPage({ pageId: p._id, action: 'submit', draftRevision: saved.draftRevision - 1, actor: writer }),
      (err) => err.status === 409,
    );
    const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', draftRevision: saved.draftRevision, actor: writer });
    await assert.rejects(
      () => svc.transitionPage({ pageId: p._id, action: 'discard', draftRevision: saved.draftRevision, actor: writer }),
      (err) => err.status === 409,
    );
    const { page: discarded } = await svc.transitionPage({ pageId: p._id, action: 'discard', draftRevision: submitted.draftRevision, actor: writer });
    assert.equal(discarded.draftStatus, 'none');
  });

  test('saving during review returns the page to draft', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    // Every transition bumps draftRevision too, so the editor saves against
    // the revision the submit left behind.
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: submitted.draftRevision, actor: editor });
    assert.equal(saved.draftStatus, 'draft');
  });

  test('submit needs a draft; an unknown action is a 400', async () => {
    const p = await page();
    await assert.rejects(() => svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer }), (err) => err.status === 400);
    await assert.rejects(() => svc.transitionPage({ pageId: p._id, action: 'publish', actor: editor }), (err) => err.status === 400);
  });

  test('restore copies an old snapshot forward into the draft without touching history', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: { metaTitle: 'First' }, draftRevision: 0, actor: writer });
    await svc.saveDraft({ pageId: p._id, seo: { metaTitle: 'Second' }, draftRevision: 1, actor: writer });
    const revisions = await svc.listRevisions(p._id);
    assert.equal(revisions[0].snapshot.seo.metaTitle, 'Second', 'newest first');
    const first = revisions[1];

    const restored = await svc.restoreRevision({ pageId: p._id, revisionId: first._id, actor: writer });
    assert.equal(restored.draft.seo.metaTitle, 'First');
    assert.equal(restored.live.seo, null, 'restore never applies');
    const after = await svc.listRevisions(p._id);
    assert.equal(after.length, 3);
    assert.equal(after[0].kind, 'restore');
    assert.equal(after[2].snapshot.seo.metaTitle, 'First', 'the old revision is unchanged');
  });

  test('a missing page is a 404', async () => {
    const id = new mongoose.Types.ObjectId();
    await assert.rejects(() => svc.getPage(id), (err) => err.status === 404);
  });

  test('markPagesBuilt stamps pages applied before the build read them, and only those', async () => {
    await svc.ensurePages();
    const startedAt = new Date();
    await SitePage.updateOne({ route: '/faq' }, { $set: { lastAppliedAt: new Date(startedAt.getTime() - 1000) } });
    await SitePage.updateOne({ route: '/glossary' }, { $set: { lastAppliedAt: new Date(startedAt.getTime() + 1000) } });
    const finishedAt = new Date(startedAt.getTime() + 60000);

    assert.equal(await svc.markPagesBuilt({ startedAt, finishedAt }), 1);
    assert.equal((await SitePage.findOne({ route: '/faq' }).lean()).lastBuiltAt.getTime(), finishedAt.getTime());
    assert.ok(!(await SitePage.findOne({ route: '/glossary' }).lean()).lastBuiltAt, 'applied after the build read the CMS');
    assert.ok(!(await SitePage.findOne({ route: '/pricing' }).lean()).lastBuiltAt, 'never applied');
    assert.equal(await svc.markPagesBuilt({ startedAt, finishedAt }), 0, 'already stamped');
  });
});
