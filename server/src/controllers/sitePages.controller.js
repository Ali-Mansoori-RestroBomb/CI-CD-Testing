import mongoose from 'mongoose';
import * as pages from '../services/sitePage.service.js';
import { canPublish } from '../services/blogPost.service.js';
import { routeEntry } from '../cms/pure/siteRoutes.js';
import { serializeSchema } from '../cms/pure/schemas/index.js';
import { previewUrl } from '../utils/previewUrl.js';

/**
 * Service errors carry their status (and, for policy/shape failures, the
 * violations). Anything untagged is unexpected and goes to the global handler.
 */
function sendError(res, next, err) {
  if (err.name === 'PolicyError') {
    return res.status(err.status || 422).json({ error: err.message, violations: err.violations });
  }
  if (err.status) return res.status(err.status).json({ error: err.message });
  return next(err);
}

/** A malformed ObjectId would otherwise surface as a 500 CastError. */
const validId = (id) => mongoose.isValidObjectId(id);
const notFound = (res) => res.status(404).json({ error: 'Page not found' });

const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * One draft covers a page's SEO and its content. The list shows them apart:
 * each part the draft actually changes takes the draft's status.
 */
function partStates(page) {
  if (!page.draft || page.draftStatus === 'none') return { seoState: 'live', contentState: 'live' };
  const pending = page.draftStatus;
  return {
    seoState: sameJson(page.draft.seo, page.live?.seo) ? 'live' : pending,
    contentState: page.draft.content == null || sameJson(page.draft.content, page.live?.content) ? 'live' : pending,
  };
}

function summary(page) {
  const entry = routeEntry(page.route) || {};
  return {
    _id: page._id,
    route: page.route,
    label: page.label,
    group: page.group,
    draftStatus: page.draftStatus,
    ...partStates(page),
    contentSource: entry.contentSource || 'code',
    wave: entry.wave ?? null,
    hasLiveSeo: !!page.live?.seo,
    lastAppliedAt: page.lastAppliedAt || null,
  };
}

export async function listPages(req, res, next) {
  try {
    const rows = await pages.listPages();
    res.json({ pages: rows.map(summary), viewer: { canPublish: canPublish(req.user) } });
  } catch (err) { sendError(res, next, err); }
}

export async function getPage(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    const page = await pages.getPage(req.params.id);
    res.json({
      page,
      entry: routeEntry(page.route),
      // The editor builds the Content tab from this; null until the page's
      // wave adds its schema.
      schema: serializeSchema(pages.contentSchemaFor(page)),
      previewBuild: await pages.previewBuildFor(page),
      previewUrl: previewUrl(page.route),
      viewer: { canPublish: canPublish(req.user) },
    });
  } catch (err) { sendError(res, next, err); }
}

const MAX_NOTE = 500;

export async function updateDraft(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    const { seo, content, draftRevision, note } = req.body || {};
    // Checked before the service: the revision row that stores the note is
    // written after the page update, so a bad note there would 500 with the
    // draft already saved.
    if (note !== undefined && note !== null && typeof note !== 'string') {
      return res.status(400).json({ error: 'note must be text' });
    }
    const cleanNote = (note || '').trim().slice(0, MAX_NOTE);
    const result = await pages.saveDraft({ pageId: req.params.id, seo, content, draftRevision, actor: req.user, note: cleanNote });
    res.json(result);
  } catch (err) { sendError(res, next, err); }
}

export async function transitionPage(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    const { action, draftRevision } = req.body || {};
    const result = await pages.transitionPage({ pageId: req.params.id, action, draftRevision, actor: req.user });
    res.json(result);
  } catch (err) { sendError(res, next, err); }
}

export async function requestPreview(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    res.json(await pages.requestPreview({ pageId: req.params.id, actor: req.user }));
  } catch (err) { sendError(res, next, err); }
}

export async function listRevisions(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    res.json({ revisions: await pages.listRevisions(req.params.id) });
  } catch (err) { sendError(res, next, err); }
}

export async function restoreRevision(req, res, next) {
  try {
    if (!validId(req.params.id) || !validId(req.params.revisionId)) return notFound(res);
    const page = await pages.restoreRevision({ pageId: req.params.id, revisionId: req.params.revisionId, actor: req.user });
    res.json({ page });
  } catch (err) { sendError(res, next, err); }
}
