/**
 * The single write path for SitePage, in the spirit of blogPost.service.js.
 *
 * Every change is a conditional update on `draftRevision`, so two editors can
 * never silently overwrite each other and approve always applies exactly the
 * draft that policy just checked.
 *
 * Three gates, all from server/src/cms/pure/ (spec, "Validation and policy"):
 * a save is shape-checked, a submit must be complete, an approve must meet
 * policy. The website's prebuild runs the same checkPage again.
 */

import SitePage from '../models/SitePage.js';
import SitePageRevision from '../models/SitePageRevision.js';
import SiteBuild from '../models/SiteBuild.js';
import { SITE_ROUTES, routeEntry } from '../cms/pure/siteRoutes.js';
import { normalizeSeo } from '../cms/pure/seoRules.js';
import { schemaFor, migrateContent } from '../cms/pure/schemas/index.js';
import { validateContent } from '../cms/pure/validate.js';
import { checkPage, contentViolation } from '../cms/pure/pageCheck.js';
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
 * Where the service looks up a route's registry entry and a page's schema.
 * Until Plan 3 no page has cut over and no schema exists, so tests swap these
 * to exercise content editing — the same idea as content.js's
 * _resetSnapshotForTests. Production never calls the setters.
 */
const DEFAULT_RULES = { routeEntry, schemaFor: (key) => schemaFor(key) };
let rules = DEFAULT_RULES;

export function _setContentRulesForTests(overrides) {
  rules = { ...DEFAULT_RULES, ...overrides };
}

export function _resetContentRulesForTests() {
  rules = DEFAULT_RULES;
}

/** The schema for a page's content, or null while it has none. */
export function contentSchemaFor(page) {
  return rules.schemaFor(page.schemaKey) || null;
}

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

/**
 * A draft or snapshot whose content is null means "no content change": it was
 * copied from live before the page's wave seeded it (an SEO draft opened
 * early, a pre-cutover revision). Carry the current live content and version
 * instead, so approving or restoring it can never replace live content with
 * nothing — which would fail the next live build and leave the page with no
 * content to edit.
 */
function withLiveContent(snapshot, page) {
  if (snapshot?.content !== null && snapshot?.content !== undefined) return snapshot;
  return { ...snapshot, content: page.live?.content ?? null, schemaVersion: page.live?.schemaVersion || 0 };
}

/**
 * The schema a content edit is checked against. Refuses when the page is
 * still served from code, has no live content to edit yet (its wave's seed
 * has not run), or its live content is behind its schema (someone forgot
 * migrate-site-content.js after a schema change).
 */
function editableSchema(page) {
  const entry = rules.routeEntry(page.route);
  if (entry?.contentSource !== 'cms') {
    throw fail(`This page's content is still served from code. It becomes editable here in wave ${entry?.wave ?? '?'}.`, 400);
  }
  const schema = contentSchemaFor(page);
  if (!schema) throw fail(`There is no content schema for "${page.schemaKey}"`, 500);
  if (page.live?.content === null || page.live?.content === undefined) {
    throw fail('This page has no live content yet — run the seed for its wave before editing it here.', 400);
  }
  const liveVersion = page.live.schemaVersion || 0;
  if (liveVersion !== schema.version) {
    throw fail(`This page's content is at schema version ${liveVersion}, but its schema is at ${schema.version}. Run migrate-site-content.js first.`, 409);
  }
  return schema;
}

/** Run one gate over a page's draft ('complete' for submit, 'policy' for approve and advice). */
function checkDraft(page, level) {
  const draft = page.draft || {};
  const content = draft.content ?? null;
  return checkPage({
    route: page.route,
    schema: content !== null ? contentSchemaFor(page) : null,
    seo: draft.seo || null,
    content,
    live: page.live?.content ?? null,
    level,
  });
}

/**
 * A draft's content must be at its schema's current version to be judged or
 * applied: checking v1 content against a v2 schema would refuse it for the
 * wrong reasons, or pass it and put v1 content live under a v2 schema.
 * migrate-site-content.js upgrades drafts along with live.
 */
function requireCurrentDraftVersion(page) {
  const content = page.draft?.content;
  if (content === null || content === undefined) return;
  const schema = contentSchemaFor(page);
  const version = page.draft.schemaVersion || 0;
  if (schema && version !== schema.version) {
    throw fail(`This draft's content is at schema version ${version}, but its schema is at ${schema.version}. Run migrate-site-content.js first.`, 409);
  }
}

export async function saveDraft({ pageId, seo, content, draftRevision, actor, note = '' }) {
  const page = await getPage(pageId);
  if (seo !== undefined && page.route === '@shared') throw fail('Shared blocks have no SEO of their own', 400);
  if (!Number.isInteger(draftRevision)) throw fail('draftRevision is required', 400);

  const draft = { ...baseDraft(page) };
  if (seo !== undefined) {
    const { seo: clean, errors } = normalizeSeo(seo);
    if (errors.length) throw new PolicyError(errors, { status: 400, message: 'SEO settings are malformed' });
    draft.seo = clean;
  }
  if (content !== undefined) {
    const schema = editableSchema(page);
    const { errors, content: clean } = validateContent({
      schema, content, live: page.live.content, route: page.route, level: 'shape',
    });
    if (errors.length) {
      throw new PolicyError(errors.map(contentViolation), { status: 400, message: 'The content does not fit this page' });
    }
    draft.content = clean;
    draft.schemaVersion = schema.version;
  }

  const saved = await SitePage.findOneAndUpdate(
    { _id: pageId, draftRevision },
    { $set: { draft, draftStatus: 'draft', draftSavedAt: new Date() }, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!saved) throw fail(STALE, 409);

  await record(saved._id, saved.draft, 'save', actor, note);
  return { page: saved, advice: checkDraft(saved, 'policy') };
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
    requireCurrentDraftVersion(page);
    const { errors } = checkDraft(page, 'complete');
    if (errors.length) throw new PolicyError(errors, { message: 'This draft is not finished yet' });
    // Queued before the move so the page records it in the same guarded
    // update. If the move then loses a race, an extra preview is harmless.
    const build = await enqueueBuild({
      kind: 'preview', pageId: page._id, triggeredBy: actor?.id || null, reason: `preview ${page.route}`,
    });
    const submitted = await move(page, ['draft'], { draftStatus: 'in_review', previewBuildId: build._id });
    return { page: submitted, build };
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
    requireCurrentDraftVersion(page);
    const { errors } = checkDraft(page, 'policy');
    if (errors.length) throw new PolicyError(errors);

    const applied = await move(page, ['in_review'], {
      live: withLiveContent(page.draft, page),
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

/**
 * Copies an old snapshot forward into the draft; history is never mutated.
 * A snapshot saved under an older schema version is migrated on the way in,
 * so the draft is always in the current shape. One with no content (saved
 * before the cutover) keeps the current live content.
 */
export async function restoreRevision({ pageId, revisionId, actor }) {
  const page = await getPage(pageId);
  const revision = await SitePageRevision.findOne({ _id: revisionId, pageId }).lean();
  if (!revision) throw fail('Revision not found', 404);

  let snapshot = withLiveContent(revision.snapshot, page);
  const schema = contentSchemaFor(page);
  const version = snapshot?.schemaVersion || 0;
  if (schema && snapshot?.content != null && version !== schema.version) {
    let content;
    try {
      content = migrateContent(schema, snapshot.content, version);
    } catch (err) {
      // A snapshot the schema cannot carry forward is a refused restore, not
      // a server fault: say which revision and why.
      throw fail(`Revision ${revisionId} cannot be restored: its content is at schema version ${version} and could not be migrated to ${schema.version} (${err.message})`, 400);
    }
    snapshot = { ...snapshot, content, schemaVersion: schema.version };
  }

  const restored = await SitePage.findOneAndUpdate(
    { _id: page._id, draftRevision: page.draftRevision },
    { $set: { draft: snapshot, draftStatus: 'draft', draftSavedAt: new Date() }, $inc: { draftRevision: 1 } },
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

/**
 * Queue a fresh preview build for this page's draft — the editor's "Build
 * preview" / "Rebuild preview". A preview build renders every draft on the
 * site, so this is also how a stale preview catches up. It changes no draft,
 * so draftRevision stays where it is.
 */
export async function requestPreview({ pageId, actor }) {
  const page = await getPage(pageId);
  if (page.draftStatus === 'none') throw fail('There is no draft to preview', 400);
  const build = await enqueueBuild({
    kind: 'preview', pageId: page._id, triggeredBy: actor?.id || null, reason: `preview ${page.route}`,
  });
  const updated = await SitePage.findByIdAndUpdate(page._id, { $set: { previewBuildId: build._id } }, { new: true }).lean();
  return { page: updated, build };
}

/** The preview build recorded on this page, trimmed to what the editor shows. */
export async function previewBuildFor(page) {
  if (!page?.previewBuildId) return null;
  return SiteBuild.findById(page.previewBuildId).select('kind status startedAt finishedAt createdAt').lean();
}

/**
 * Upgrade every page's live and draft content to its schema's current
 * version (spec, "Schema changes after launch"). Run on deploy after any
 * schema bumps `version` — see scripts/migrate-site-content.js — before the
 * next site build, which refuses content at the wrong version.
 *
 * A migrate() that produces content its own schema refuses is a bug in the
 * migration, so it stops here, naming the page, before that page is written.
 * Idempotent: content already at the current version is left alone.
 */
export async function migrateAllPages({ schemaFor: lookup = (key) => rules.schemaFor(key) } = {}) {
  const report = { migrated: [], skipped: 0 };

  for (const page of await SitePage.find({}).sort({ order: 1 }).lean()) {
    const schema = lookup(page.schemaKey);
    if (!schema) {
      report.skipped += 1;
      continue;
    }

    const set = {};
    let live = page.live?.content ?? null;
    const liveVersion = page.live?.schemaVersion || 0;
    if (live !== null && liveVersion !== schema.version) {
      live = migrateContent(schema, live, liveVersion);
      const { errors } = validateContent({ schema, content: live, live, route: page.route, level: 'complete' });
      if (errors.length) {
        throw new Error(`${page.route}: migrated live content does not fit schema "${schema.key}" v${schema.version}: ${errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
      }
      set['live.content'] = live;
      set['live.schemaVersion'] = schema.version;
    }

    const draft = page.draft;
    const draftVersion = draft?.schemaVersion || 0;
    if (draft?.content != null && draftVersion !== schema.version) {
      const content = migrateContent(schema, draft.content, draftVersion);
      const { errors } = validateContent({ schema, content, live, route: page.route, level: 'shape' });
      if (errors.length) {
        throw new Error(`${page.route}: migrated draft does not fit schema "${schema.key}" v${schema.version}: ${errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
      }
      set.draft = { ...draft, content, schemaVersion: schema.version };
    }

    if (Object.keys(set).length === 0) continue;
    const update = { $set: set };
    if (set.draft) update.$inc = { draftRevision: 1 };
    const done = await SitePage.findOneAndUpdate({ _id: page._id, draftRevision: page.draftRevision }, update, { new: true }).lean();
    if (!done) throw new Error(`${page.route} changed while it was being migrated — run the migration again`);
    report.migrated.push(page.route);
  }

  return report;
}
