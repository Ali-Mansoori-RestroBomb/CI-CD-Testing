/**
 * The single write path for SitePage, in the spirit of blogPost.service.js.
 *
 * Every change is a conditional update on `draftRevision`, so two editors can
 * never silently overwrite each other and approve always applies exactly the
 * draft that policy just checked.
 */

import SitePage from '../models/SitePage.js';
import SitePageRevision from '../models/SitePageRevision.js';
import { SITE_ROUTES } from '../cms/pure/siteRoutes.js';
import { normalizeSeo, checkSeo } from '../cms/pure/seoRules.js';
import { canPublish } from './blogPost.service.js';
import { enqueueBuild } from './siteBuild.service.js';

/** A refused change that carries the rules it broke. */
export class PolicyError extends Error {
  constructor(violations, { status = 422, message = 'Page does not meet publishing policy' } = {}) {
    super(message);
    this.name = 'PolicyError';
    this.violations = violations;
    this.status = status;
  }
}

function fail(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const STALE = 'Someone else changed this page since you opened it. Reload to see their changes.';

/**
 * Makes sure every registry route has a document and carries the registry's
 * current label/group/order. Runs on every list, so it must be a true no-op
 * when nothing changed: Mongoose's automatic timestamps would add
 * `$set: { updatedAt }` to every op and rewrite all 21 documents per GET.
 * They are off here; a new page gets its timestamps on insert instead.
 */
export async function ensurePages() {
  const now = new Date();
  await SitePage.bulkWrite(SITE_ROUTES.map((r, order) => ({
    updateOne: {
      filter: { route: r.route },
      update: {
        $set: { label: r.label, group: r.group, schemaKey: r.schemaKey, order },
        $setOnInsert: {
          route: r.route,
          live: { seo: null, content: null, schemaVersion: 0 },
          draft: null,
          draftStatus: 'none',
          draftRevision: 0,
          createdAt: now,
          updatedAt: now,
        },
      },
      upsert: true,
      timestamps: false,
    },
  })));
}

export async function listPages() {
  await ensurePages();
  return SitePage.find({}).sort({ order: 1 }).lean();
}

export async function getPage(pageId) {
  const page = await SitePage.findById(pageId).lean();
  if (!page) throw fail('Page not found', 404);
  return page;
}

async function record(pageId, snapshot, kind, actor, note = '') {
  await SitePageRevision.create({ pageId, snapshot, kind, editedBy: actor?.id || null, note });
}

/** The draft to build on: the existing draft, or a copy of live. */
function baseDraft(page) {
  return page.draft || {
    seo: page.live?.seo || null,
    content: page.live?.content ?? null,
    schemaVersion: page.live?.schemaVersion || 0,
  };
}

export async function saveDraft({ pageId, seo, content, draftRevision, actor, note = '' }) {
  const page = await getPage(pageId);
  if (content !== undefined) throw fail('Content editing for this page is not available yet', 400);
  if (seo !== undefined && page.route === '@shared') throw fail('Shared blocks have no SEO of their own', 400);
  if (!Number.isInteger(draftRevision)) throw fail('draftRevision is required', 400);

  const draft = { ...baseDraft(page) };
  if (seo !== undefined) {
    const { seo: clean, errors } = normalizeSeo(seo);
    if (errors.length) throw new PolicyError(errors, { status: 400, message: 'SEO settings are malformed' });
    draft.seo = clean;
  }

  const saved = await SitePage.findOneAndUpdate(
    { _id: pageId, draftRevision },
    { $set: { draft, draftStatus: 'draft' }, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!saved) throw fail(STALE, 409);

  await record(saved._id, saved.draft, 'save', actor, note);
  return { page: saved, advice: checkSeo(saved.draft.seo, { route: saved.route }) };
}

function requirePublisher(actor) {
  if (!canPublish(actor)) throw fail('Only an editor can approve or reject page changes', 403);
}

/** Move the draft between statuses, guarded on the revision we read. */
async function move(page, fromStatuses, set) {
  const moved = await SitePage.findOneAndUpdate(
    { _id: page._id, draftRevision: page.draftRevision, draftStatus: { $in: fromStatuses } },
    { $set: set, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!moved) throw fail(STALE, 409);
  return moved;
}

/**
 * `draftRevision` pins a transition to the draft its caller was looking at.
 * Approve and reject require it: an approver judges a diff, and a writer can
 * save and resubmit new content while that diff is on screen — without the
 * pin, Approve would apply content no human reviewed. Submit and discard
 * accept it and check it when given.
 */
export async function transitionPage({ pageId, action, draftRevision, actor }) {
  const page = await getPage(pageId);
  const status = page.draftStatus;

  if (action === 'approve' || action === 'reject') {
    requirePublisher(actor);
    if (draftRevision === undefined || draftRevision === null) {
      throw fail(`draftRevision is required to ${action} a page`, 400);
    }
  }
  if (draftRevision !== undefined && draftRevision !== null) {
    if (!Number.isInteger(draftRevision)) throw fail('draftRevision must be a whole number', 400);
    if (draftRevision !== page.draftRevision) throw fail(STALE, 409);
  }

  if (action === 'submit') {
    if (status !== 'draft') throw fail(`Only a draft can be submitted (this page is "${status}")`, 400);
    return { page: await move(page, ['draft'], { draftStatus: 'in_review' }), build: null };
  }

  if (action === 'discard') {
    if (status === 'none') throw fail('There is no draft to discard', 400);
    return { page: await move(page, ['draft', 'in_review'], { draft: null, draftStatus: 'none' }), build: null };
  }

  if (action === 'reject') {
    if (status !== 'in_review') throw fail('Only a page in review can be rejected', 400);
    return { page: await move(page, ['in_review'], { draftStatus: 'draft' }), build: null };
  }

  if (action === 'approve') {
    if (status !== 'in_review') throw fail('Only a page in review can be approved', 400);
    const { errors } = checkSeo(page.draft?.seo, { route: page.route });
    if (errors.length) throw new PolicyError(errors);

    const applied = await move(page, ['in_review'], {
      live: page.draft,
      draft: null,
      draftStatus: 'none',
      lastAppliedAt: new Date(),
      lastAppliedBy: actor?.id || null,
    });
    await record(applied._id, applied.live, 'apply', actor);
    const build = await enqueueBuild({ triggeredBy: actor?.id || null, reason: `applied ${applied.route}` });
    return { page: applied, build };
  }

  throw fail(`"${action}" is not something a page can do`, 400);
}

export async function listRevisions(pageId) {
  // _id breaks createdAt ties in insertion order (see blogPost.service.js).
  return SitePageRevision.find({ pageId }).sort({ createdAt: -1, _id: -1 }).lean();
}

export async function restoreRevision({ pageId, revisionId, actor }) {
  const page = await getPage(pageId);
  const revision = await SitePageRevision.findOne({ _id: revisionId, pageId }).lean();
  if (!revision) throw fail('Revision not found', 404);

  const restored = await SitePage.findOneAndUpdate(
    { _id: page._id, draftRevision: page.draftRevision },
    { $set: { draft: revision.snapshot, draftStatus: 'draft' }, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!restored) throw fail(STALE, 409);

  await record(restored._id, restored.draft, 'restore', actor, `restored revision ${revisionId}`);
  return restored;
}

/**
 * A live build read the CMS at `startedAt`, so every apply made at or before
 * then is now on the site. The runner calls this after a live build
 * publishes; the spec's `lastBuiltAt`.
 */
export async function markPagesBuilt({ startedAt, finishedAt = new Date() }) {
  if (!startedAt) return 0;
  const res = await SitePage.updateMany(
    {
      lastAppliedAt: { $ne: null, $lte: startedAt },
      $expr: { $lt: [{ $ifNull: ['$lastBuiltAt', new Date(0)] }, '$lastAppliedAt'] },
    },
    { $set: { lastBuiltAt: finishedAt } },
    { timestamps: false },
  );
  return res.modifiedCount;
}
