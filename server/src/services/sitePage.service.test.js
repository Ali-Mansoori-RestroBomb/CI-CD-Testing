// The service is the only thing allowed to change a SitePage, so these tests
// are the contract: who may move a page's draft where, what reaches `live`,
// and what gets written down.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { routeEntry } from '../cms/pure/siteRoutes.js';
import { text, textarea, group, list, locked } from '../cms/pure/fields.js';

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
    // Submit also queued a preview build; approve queues exactly one live one.
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 1);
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
    // Submit queued a preview build; the refused approve queues no live one.
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);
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
    // Both submits queued preview builds; neither stale approve/reject queues a live one.
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);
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

  test('submit queues a preview build and records it on the page', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: submitted, build } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    assert.equal(build.kind, 'preview');
    assert.equal(String(build.pageId), String(p._id));
    assert.equal(String(submitted.previewBuildId), String(build._id));
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);
  });

  test('every save and restore stamps draftSavedAt', async () => {
    const p = await page();
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    assert.ok(saved.draftSavedAt instanceof Date);
    const [revision] = await svc.listRevisions(p._id);
    await new Promise((r) => setTimeout(r, 5));
    const restored = await svc.restoreRevision({ pageId: p._id, revisionId: revision._id, actor: writer });
    assert.ok(restored.draftSavedAt > saved.draftSavedAt);
  });

  test('requestPreview needs a draft, queues a preview, and never bumps draftRevision', async () => {
    const p = await page();
    await assert.rejects(() => svc.requestPreview({ pageId: p._id, actor: writer }), (err) => err.status === 400);
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: after, build } = await svc.requestPreview({ pageId: p._id, actor: writer });
    assert.equal(build.kind, 'preview');
    assert.equal(after.draftRevision, saved.draftRevision);
    assert.equal(String(after.previewBuildId), String(build._id));
    assert.equal((await svc.previewBuildFor(after)).status, 'pending');
    assert.equal(await svc.previewBuildFor({ previewBuildId: null }), null);
  });

  describe('content', () => {
    const FAQ = {
      key: 'faq',
      version: 1,
      tokens: ['priceFrom'],
      fields: {
        hero: group({ title: text({ max: 60 }), sub: textarea({ max: 200, optional: true }) }),
        questions: list({ min: 1, item: group({ q: text({ max: 120 }), a: textarea({ max: 600 }) }) }),
      },
    };
    const LIVE = { hero: { title: 'Questions', sub: '' }, questions: [{ q: 'How long?', a: 'An afternoon.' }] };
    const edited = (fn) => { const c = JSON.parse(JSON.stringify(LIVE)); fn(c); return c; };

    // /faq is on the CMS under `schema`; a test that changes the schema
    // mid-way calls this again, and the next test starts from FAQ.
    const useSchema = (schema) => svc._setContentRulesForTests({
      routeEntry: (route) => (route === '/faq' ? { ...routeEntry(route), contentSource: 'cms' } : routeEntry(route)),
      schemaFor: (key) => (key === 'faq' ? schema : null),
    });
    beforeEach(() => useSchema(FAQ));
    after(() => svc._resetContentRulesForTests());

    async function seeded({ schemaVersion = 1 } = {}) {
      const p = await page('/faq');
      await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': LIVE, 'live.schemaVersion': schemaVersion } });
      return SitePage.findById(p._id).lean();
    }

    test('a page on the CMS saves content into the draft, normalized, and live is untouched', async () => {
      const p = await seeded();
      const { page: saved } = await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.hero.title = '  Answers  '; }), draftRevision: 0, actor: writer });
      assert.equal(saved.draft.content.hero.title, 'Answers');
      assert.equal(saved.draft.schemaVersion, 1);
      assert.equal(saved.live.content.hero.title, 'Questions');
      assert.equal(await SitePageRevision.countDocuments({ pageId: p._id, kind: 'save' }), 1);
    });

    test('content that does not fit is a 400 naming content.<path>, and nothing is saved', async () => {
      const p = await seeded();
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: edited((c) => { c.hero.extra = 'x'; }), draftRevision: 0, actor: writer }),
        (err) => err.name === 'PolicyError' && err.status === 400 && err.violations[0].field === 'content.hero.extra',
      );
      assert.equal((await SitePage.findById(p._id).lean()).draftStatus, 'none');
    });

    test('an unfinished draft saves, and submit refuses it with 422', async () => {
      const p = await seeded();
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.hero.title = ''; }), draftRevision: 0, actor: writer });
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer }),
        (err) => err.status === 422 && err.violations.some((v) => v.rule === 'required' && v.field === 'content.hero.title'),
      );
      assert.equal((await SitePage.findById(p._id).lean()).draftStatus, 'draft');
      assert.equal(await SiteBuild.countDocuments({}), 0, 'a refused submit queues no preview');
    });

    test('save advice shows what approve would refuse, without blocking the save', async () => {
      const p = await seeded();
      const { page: saved, advice } = await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.questions[0].a = 'From ₹999 a month.'; }), draftRevision: 0, actor: writer });
      assert.equal(saved.draftStatus, 'draft');
      assert.equal(advice.errors[0].rule, 'price_figure');
      assert.equal(advice.errors[0].field, 'content.questions[0].a');
    });

    test('approve refuses content that breaks policy, and applies content that meets it', async () => {
      const p = await seeded();
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.questions[0].a = 'From ₹999 a month.'; }), draftRevision: 0, actor: writer });
      const { page: s1 } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: s1.draftRevision, actor: editor }),
        (err) => err.status === 422 && err.violations[0].rule === 'price_figure',
      );
      const { page: rejected } = await svc.transitionPage({ pageId: p._id, action: 'reject', draftRevision: s1.draftRevision, actor: editor });
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.questions[0].a = 'From {priceFrom} a year.'; }), draftRevision: rejected.draftRevision, actor: writer });
      const { page: s2 } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
      const { page: applied } = await svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: s2.draftRevision, actor: editor });
      assert.equal(applied.live.content.questions[0].a, 'From {priceFrom} a year.');
      assert.equal(applied.live.schemaVersion, 1);
      assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 1);
    });

    test('a page still on code refuses content and says which wave frees it', async () => {
      const p = await page('/roi-calculator');
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: {}, draftRevision: 0, actor: writer }),
        (err) => err.status === 400 && /wave 2/.test(err.message),
      );
    });

    test('a page with no live content yet cannot be edited', async () => {
      const p = await page('/faq');
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: LIVE, draftRevision: 0, actor: writer }),
        (err) => err.status === 400 && /seed/.test(err.message),
      );
    });

    test('live content behind its schema version is a 409 until it is migrated', async () => {
      const p = await seeded({ schemaVersion: 0 });
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: LIVE, draftRevision: 0, actor: writer }),
        (err) => err.status === 409 && /migrate-site-content/.test(err.message),
      );
    });

    test('an SEO-only save on a CMS page keeps the live content in the draft', async () => {
      const p = await seeded();
      const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
      assert.deepEqual(saved.draft.content, LIVE);
    });

    test('an SEO draft opened before the seed does not wipe the seeded content on approve', async () => {
      // The draft copied live.content = null; the wave's seed then filled live.
      const p = await page('/faq');
      await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
      await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': LIVE, 'live.schemaVersion': 1 } });
      const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
      assert.equal(submitted.draft.content, null, 'the draft itself still says "no content change"');

      const { page: applied } = await svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: submitted.draftRevision, actor: editor });
      assert.equal(applied.live.seo.metaTitle, GOOD.metaTitle);
      assert.deepEqual(applied.live.content, LIVE);
      assert.equal(applied.live.schemaVersion, 1);
      const [apply] = await SitePageRevision.find({ pageId: p._id, kind: 'apply' }).lean();
      assert.deepEqual(apply.snapshot.content, LIVE, 'the apply revision records what went live');
    });

    test('restoring a revision from before the cutover keeps the live content in the draft', async () => {
      const p = await page('/faq');
      await svc.saveDraft({ pageId: p._id, seo: { metaTitle: 'Before the cutover' }, draftRevision: 0, actor: writer });
      const [old] = await svc.listRevisions(p._id);
      assert.equal(old.snapshot.content, null);
      await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': LIVE, 'live.schemaVersion': 1 } });

      const restored = await svc.restoreRevision({ pageId: p._id, revisionId: old._id, actor: writer });
      assert.equal(restored.draft.seo.metaTitle, 'Before the cutover');
      assert.deepEqual(restored.draft.content, LIVE);
      assert.equal(restored.draft.schemaVersion, 1);
    });

    test('a draft behind its schema version is refused at submit and approve until it is migrated', async () => {
      const p = await seeded();
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.hero.title = 'Answers'; }), draftRevision: 0, actor: writer });
      const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });

      // A deploy bumps the schema; migrate-site-content.js has not run yet.
      useSchema({ ...FAQ, version: 2, migrate: (content) => content });
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: submitted.draftRevision, actor: editor }),
        (err) => err.status === 409 && /migrate-site-content\.js/.test(err.message),
      );
      const after = await SitePage.findById(p._id).lean();
      assert.equal(after.live.content.hero.title, 'Questions', 'live untouched');
      assert.equal(after.draftStatus, 'in_review');
      assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);

      const { page: rejected } = await svc.transitionPage({ pageId: p._id, action: 'reject', draftRevision: after.draftRevision, actor: editor });
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action: 'submit', draftRevision: rejected.draftRevision, actor: writer }),
        (err) => err.status === 409 && /migrate-site-content\.js/.test(err.message),
      );
    });

    test('a revision its schema cannot migrate is a 400 naming the revision and why, and the draft is untouched', async () => {
      useSchema({ ...FAQ, version: 2, migrate: (content, from) => { throw new Error(`no path from ${from}`); } });
      const p = await seeded({ schemaVersion: 2 });
      const old = await SitePageRevision.create({ pageId: p._id, snapshot: { seo: null, content: LIVE, schemaVersion: 1 }, kind: 'save' });
      await assert.rejects(
        () => svc.restoreRevision({ pageId: p._id, revisionId: old._id, actor: writer }),
        (err) => err.status === 400 && err.message.includes(String(old._id)) && /no path from 1/.test(err.message),
      );
      const after = await SitePage.findById(p._id).lean();
      assert.equal(after.draft, null);
      assert.equal(after.draftRevision, 0);
      assert.equal(await SitePageRevision.countDocuments({ pageId: p._id, kind: 'restore' }), 0);
    });

    test('contentSchemaFor follows the rules in force', async () => {
      const p = await seeded();
      assert.equal(svc.contentSchemaFor(p), FAQ);
      assert.equal(svc.contentSchemaFor({ schemaKey: 'glossary' }), null);
    });
  });

  // Editors change copy, never structure: a locked value must equal live, a
  // fixed list keeps live's length, and a keyed free list's items must each
  // match a live item. These pin the server's refusals.
  describe('content structure', () => {
    const TOUR = {
      key: 'faq',
      version: 1,
      tokens: [],
      fields: {
        tabs: list({ fixed: true, item: group({ frame: locked(), label: text({ max: 30 }) }) }),
        cards: list({ item: group({ id: locked(), title: text({ max: 60 }) }) }),
      },
    };
    const LIVE = {
      tabs: [{ frame: 'orders', label: 'Orders' }, { frame: 'kds', label: 'Kitchen' }],
      cards: [{ id: 'qr', title: 'Scan to order' }, { id: 'pos', title: 'Bill at the counter' }],
    };
    const edited = (fn, from = LIVE) => { const c = JSON.parse(JSON.stringify(from)); fn(c); return c; };
    const useSchema = (schema) => svc._setContentRulesForTests({
      routeEntry: (route) => (route === '/faq' ? { ...routeEntry(route), contentSource: 'cms' } : routeEntry(route)),
      schemaFor: (key) => (key === 'faq' ? schema : null),
    });
    beforeEach(() => useSchema(TOUR));
    after(() => svc._resetContentRulesForTests());

    async function seeded(content = LIVE, schemaVersion = 1) {
      const p = await page('/faq');
      await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': content, 'live.schemaVersion': schemaVersion } });
      return SitePage.findById(p._id).lean();
    }

    // The code shipped a new tab and dropped the "pos" card; live was reseeded.
    const RESHAPED = {
      tabs: [{ frame: 'orders', label: 'Orders' }, { frame: 'menu', label: 'Menu' }],
      cards: [{ id: 'qr', title: 'Scan to order' }, { id: 'waitlist', title: 'Join the queue' }],
    };

    test('saveDraft refuses a changed locked value with 400 naming content.<path>, and saves nothing', async () => {
      const p = await seeded();
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: edited((c) => { c.tabs[1].frame = 'menu'; }), draftRevision: 0, actor: writer }),
        (err) => err.status === 400 && err.violations.some((v) => v.rule === 'locked_changed' && v.field === 'content.tabs[1].frame'),
      );
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: edited((c) => { c.cards[0].id = 'loyalty'; }), draftRevision: 0, actor: writer }),
        (err) => err.status === 400 && err.violations.some((v) => v.rule === 'locked_changed' && v.field === 'content.cards[0]'),
      );
      const after = await SitePage.findById(p._id).lean();
      assert.equal(after.draftStatus, 'none');
      assert.equal(await SitePageRevision.countDocuments({ pageId: p._id }), 0);
    });

    test('saveDraft refuses a fixed list that grows or shrinks with 400', async () => {
      const p = await seeded();
      for (const change of [(c) => { c.tabs.pop(); }, (c) => { c.tabs.push({ frame: 'kds', label: 'Again' }); }]) {
        await assert.rejects(
          () => svc.saveDraft({ pageId: p._id, content: edited(change), draftRevision: 0, actor: writer }),
          (err) => err.status === 400 && err.violations.some((v) => v.rule === 'fixed_list' && v.field === 'content.tabs'),
        );
      }
      assert.equal((await SitePage.findById(p._id).lean()).draftStatus, 'none');
    });

    test('reordering and retitling a keyed free list is a copy change, and saves', async () => {
      const p = await seeded();
      const content = edited((c) => { c.cards.reverse(); c.cards[0].title = 'Bill in seconds'; });
      const { page: saved } = await svc.saveDraft({ pageId: p._id, content, draftRevision: 0, actor: writer });
      assert.deepEqual(saved.draft.content.cards.map((c) => c.id), ['pos', 'qr']);
    });

    test('a restored snapshot that no longer fits live is refused at submit with 422', async () => {
      const p = await seeded();
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.cards[1].title = 'Bill in seconds'; }), draftRevision: 0, actor: writer });
      const [old] = await svc.listRevisions(p._id);
      await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': RESHAPED, draft: null, draftStatus: 'none' } });

      // Restore copies history forward without judging it…
      const restored = await svc.restoreRevision({ pageId: p._id, revisionId: old._id, actor: writer });
      assert.equal(restored.draft.content.tabs[1].frame, 'kds');
      // …so submit is where a snapshot that points at code live no longer has stops.
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action: 'submit', draftRevision: restored.draftRevision, actor: writer }),
        (err) => err.status === 422
          && err.violations.some((v) => v.rule === 'locked_changed' && v.field === 'content.tabs[1].frame')
          && err.violations.some((v) => v.rule === 'locked_changed' && v.field === 'content.cards[1]'),
      );
      assert.equal((await SitePage.findById(p._id).lean()).draftStatus, 'draft');
      assert.equal(await SiteBuild.countDocuments({}), 0);
    });

    test('a restored snapshot that stops fitting live while in review is refused at approve with 422', async () => {
      const p = await seeded();
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.tabs[0].label = 'All orders'; }), draftRevision: 0, actor: writer });
      const [old] = await svc.listRevisions(p._id);
      const { page: resaved } = await svc.saveDraft({ pageId: p._id, content: LIVE, draftRevision: 1, actor: writer });
      const restored = await svc.restoreRevision({ pageId: p._id, revisionId: old._id, actor: writer });
      assert.ok(restored.draftRevision > resaved.draftRevision);
      const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });

      // Live is reshaped by the code while the restored draft waits for review.
      await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': RESHAPED } });
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: submitted.draftRevision, actor: editor }),
        (err) => err.status === 422 && err.violations.some((v) => v.rule === 'locked_changed' && v.field === 'content.tabs[1].frame'),
      );
      const after = await SitePage.findById(p._id).lean();
      assert.deepEqual(after.live.content, RESHAPED, 'live untouched');
      assert.equal(after.draftStatus, 'in_review');
      assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);
    });

    test('restore migrates a snapshot saved under an older schema version to the current one', async () => {
      const V2 = {
        ...TOUR,
        version: 2,
        // v1 called a card's title `name`.
        migrate(content, from) {
          if (from !== 1) throw new Error(`no path from ${from}`);
          return { ...content, cards: content.cards.map(({ id, name }) => ({ id, title: name })) };
        },
      };
      useSchema(V2);
      const p = await seeded(LIVE, 2);
      const v1 = { tabs: LIVE.tabs, cards: [{ id: 'pos', name: 'Old counter copy' }, { id: 'qr', name: 'Old scan copy' }] };
      const old = await SitePageRevision.create({ pageId: p._id, snapshot: { seo: null, content: v1, schemaVersion: 1 }, kind: 'save' });

      const restored = await svc.restoreRevision({ pageId: p._id, revisionId: old._id, actor: writer });
      assert.equal(restored.draft.schemaVersion, 2);
      assert.deepEqual(restored.draft.content.cards, [{ id: 'pos', title: 'Old counter copy' }, { id: 'qr', title: 'Old scan copy' }]);
      assert.deepEqual(old.snapshot.content, v1, 'history is not rewritten');
      // The migrated draft is in the current shape, so it can go to review.
      const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
      assert.equal(submitted.draftStatus, 'in_review');
    });
  });

  test('migrateAllPages upgrades live and draft content, bumps the draft revision, and is idempotent', async () => {
    const V2 = {
      key: 'faq',
      version: 2,
      tokens: [],
      fields: { hero: group({ title: text({ max: 60 }) }) },
      migrate(content, from) {
        if (from !== 1) throw new Error(`no path from ${from}`);
        return { hero: { title: content.title } };
      },
    };
    const lookup = (key) => (key === 'faq' ? V2 : null);
    const p = await page('/faq');
    await SitePage.updateOne({ _id: p._id }, {
      $set: {
        'live.content': { title: 'Live' },
        'live.schemaVersion': 1,
        draft: { seo: null, content: { title: 'Draft' }, schemaVersion: 1 },
        draftStatus: 'draft',
        draftRevision: 4,
      },
    });

    const first = await svc.migrateAllPages({ schemaFor: lookup });
    assert.deepEqual(first.migrated, ['/faq']);
    assert.equal(first.skipped, 20);
    const after = await SitePage.findById(p._id).lean();
    assert.deepEqual(after.live.content, { hero: { title: 'Live' } });
    assert.equal(after.live.schemaVersion, 2);
    assert.deepEqual(after.draft.content, { hero: { title: 'Draft' } });
    assert.equal(after.draft.schemaVersion, 2);
    assert.equal(after.draftRevision, 5, 'a migrated draft sends open editors to reload');

    const second = await svc.migrateAllPages({ schemaFor: lookup });
    assert.deepEqual(second.migrated, []);
  });

  test('a migration that produces content its schema refuses stops, naming the page, and changes nothing', async () => {
    const BAD = {
      key: 'faq',
      version: 2,
      tokens: [],
      fields: { hero: group({ title: text({ max: 5 }) }) },
      migrate: (content) => ({ hero: { title: content.title } }),
    };
    const p = await page('/faq');
    await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': { title: 'Much too long' }, 'live.schemaVersion': 1 } });
    await assert.rejects(() => svc.migrateAllPages({ schemaFor: (k) => (k === 'faq' ? BAD : null) }), /\/faq/);
    assert.equal((await SitePage.findById(p._id).lean()).live.schemaVersion, 1);
  });
});
