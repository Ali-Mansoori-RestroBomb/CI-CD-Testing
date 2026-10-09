import crypto from 'node:crypto';
import mongoose from 'mongoose';
import MenuExtraction from '../models/MenuExtraction.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { deps } from '../services/menuExtraction/deps.js';
import { runJob } from '../services/menuExtraction/runner.js';
import { resolveMime, EXT_FOR_MIME } from '../services/menuExtraction/mime.js';
import { buildReviewRows, annotateMatches, rowToImportRow, commitBlockers } from '../services/menuExtraction/reviewRows.js';
import { discardPartialCommit } from '../services/menuExtraction/commitCleanup.js';
import ConnectImport from '../models/ConnectImport.js';
import Order from '../models/Order.js';
import { rollbackImport } from '../services/connect/ingest.service.js';
import { buildMenuItemPayload, upsertMenuItemPayloads, buildPhotoMergeUpdate } from '../services/menuImport.service.js';

export const MAX_ATTEMPTS = 3;
const MAX_DRAFT_ROWS = 2000;
// priceVariants feeds annotateMatches' existing_variants_kept warning.
const CATALOG_FIELDS = 'name category price priceVariants';

async function loadJob(req, res, select) {
  const { id, jobId } = req.params;
  if (!mongoose.isValidObjectId(jobId)) { res.status(404).json({ error: 'Not found' }); return null; }
  const q = MenuExtraction.findOne({ _id: jobId, restaurantId: id });
  const job = await (select ? q.select(select) : q).lean();
  if (!job) res.status(404).json({ error: 'Not found' });
  return job;
}

export async function assembleRows(job) {
  const catalog = await MenuItem.find({ restaurantId: job.restaurantId }).select(CATALOG_FIELDS).lean();
  const draftRows = job.draft?.rows || [];
  const fresh = buildReviewRows(job.files, {
    skipFileIndexes: job.draft?.fileIndexes || [],
    existingRows: draftRows,
  });
  return annotateMatches([...draftRows, ...fresh], catalog);
}

function publicJob(job) {
  return {
    id: job._id,
    status: job.status,
    files: job.files.map(({ name, mime, status, error, issues, url, attempts }) => ({ name, mime, status, error, issues: issues || [], url, attempts })),
    totals: job.totals,
    commit: job.commit?.committedAt
      ? { created: job.commit.created, updated: job.commit.updated, skipped: job.commit.skipped, committedAt: job.commit.committedAt }
      : null,
    createdAt: job.createdAt,
  };
}

export async function listJobs(req, res, next) {
  try {
    const jobs = await MenuExtraction.find({ restaurantId: req.params.id })
      .sort({ createdAt: -1 }).limit(20).select('status createdAt files.status totals commit.created').lean();
    res.json({ jobs: jobs.map((j) => ({
      id: j._id, status: j.status, createdAt: j.createdAt, fileCount: j.files.length,
      costUsd: j.totals?.costUsd || 0, created: j.commit?.created ?? null,
    })) });
  } catch (err) { next(err); }
}

export async function createJob(req, res, next) {
  try {
    const rid = req.params.id;
    if (!req.files?.length) return res.status(400).json({ error: 'No files attached', code: 'NO_FILES' });
    const restaurant = await Restaurant.findById(rid).select('name').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const jobId = new mongoose.Types.ObjectId();
    const seen = new Set();
    const accepted = [];
    for (const file of req.files) {
      const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
      if (seen.has(sha256)) continue;
      seen.add(sha256);
      accepted.push({ file, sha256, mime: resolveMime(file) });
    }

    const now = new Date();
    const files = [];
    try {
      for (const [i, { file, sha256, mime }] of accepted.entries()) {
        const storageKey = `menu-extractions/${rid}/${jobId}/${i}-${sha256.slice(0, 12)}.${EXT_FOR_MIME[mime]}`;
        const url = await deps.putObject({ key: storageKey, body: file.buffer, contentType: mime });
        files.push({ name: String(file.originalname || `file-${i}`).slice(0, 255), mime, size: file.size, sha256, storageKey, url, status: 'queued', queuedAt: now });
      }
    } catch (err) {
      if (/storage/i.test(err.message || '')) return res.status(503).json({ error: 'Photo storage is not configured' });
      throw err;
    }

    await MenuExtraction.create({ _id: jobId, restaurantId: rid, createdBy: req.user.id, files });
    await req.audit('menu_extraction.upload', 'restaurant', 'restaurant', rid, restaurant.name, { after: { jobId, files: files.length } });

    res.status(202).json({ id: jobId, skippedDuplicates: req.files.length - accepted.length });
    runJob(jobId, accepted.map((a) => a.file.buffer)).catch((err) => console.error('[menu-extraction] job failed:', err.message));
  } catch (err) { next(err); }
}

export async function getJob(req, res, next) {
  try {
    const job = await loadJob(req, res);
    if (!job) return;
    const rows = job.status === 'extracting' ? [] : await assembleRows(job);
    res.json({ job: publicJob(job), rows });
  } catch (err) { next(err); }
}

export async function retryFile(req, res, next) {
  try {
    const job = await loadJob(req, res);
    if (!job) return;
    const index = Number(req.params.index);
    const file = job.files[index];
    if (!Number.isInteger(index) || !file) return res.status(404).json({ error: 'Not found' });
    if (job.status !== 'review' || file.status !== 'failed') return res.status(409).json({ error: 'Only a failed file of a job in review can be retried' });
    if (file.attempts >= MAX_ATTEMPTS) return res.status(409).json({ error: `Tried ${MAX_ATTEMPTS} times — retake the photo and upload it again` });
    if (!file.url) return res.status(410).json({ error: 'The source file has been purged' });

    const bytes = await deps.fetchBytes(file.url);
    const moved = await MenuExtraction.updateOne(
      { _id: job._id, status: 'review', [`files.${index}.status`]: 'failed' },
      {
        $set: { status: 'extracting', [`files.${index}.status`]: 'queued', [`files.${index}.queuedAt`]: new Date() },
        $pull: { 'draft.rows': { fileIndex: index }, 'draft.fileIndexes': index },
      }
    );
    if (!moved.modifiedCount) return res.status(409).json({ error: 'Job changed — reload and try again' });
    await req.audit('menu_extraction.retry', 'restaurant', 'restaurant', job.restaurantId, null, { after: { jobId: job._id, index } });
    res.status(202).json({ ok: true });
    runJob(job._id, job.files.map((_, i) => (i === index ? bytes : null))).catch((err) => console.error('[menu-extraction] retry failed:', err.message));
  } catch (err) { next(err); }
}

export async function saveDraft(req, res, next) {
  try {
    const rows = req.body?.rows;
    if (!Array.isArray(rows) || rows.length > MAX_DRAFT_ROWS) return res.status(400).json({ error: 'rows must be an array' });
    const job = await loadJob(req, res, 'status files.status');
    if (!job) return;
    const fileIndexes = job.files.map((f, i) => (f.status === 'done' ? i : null)).filter((i) => i != null);
    const savedAt = new Date();
    const r = await MenuExtraction.updateOne(
      { _id: job._id, status: 'review' },
      { $set: { draft: { rows, fileIndexes, savedAt } } }
    );
    if (!r.modifiedCount) return res.status(409).json({ error: 'This job can no longer be edited' });
    res.json({ savedAt });
  } catch (err) { next(err); }
}

const STATUS_CONFLICT = {
  extracting: 'Extraction still running — wait for every page to finish',
  committing: 'Commit already in progress',
  committed: 'Already committed',
  undoing: 'Undo in progress',
  undone: 'This import was undone — start a new upload',
};

export async function commitJob(req, res, next) {
  let jobId = null;
  try {
    const bodyRows = req.body?.rows;
    if (bodyRows !== undefined) {
      if (!Array.isArray(bodyRows)) return res.status(400).json({ error: 'rows must be an array' });
      if (bodyRows.length > MAX_DRAFT_ROWS) return res.status(400).json({ error: `At most ${MAX_DRAFT_ROWS} rows` });
      if (bodyRows.some((r) => r === null || typeof r !== 'object' || Array.isArray(r))) return res.status(400).json({ error: 'Each row must be an object' });
    }
    const job = await loadJob(req, res, 'status');
    if (!job) return;
    jobId = job._id;
    const claimed = await MenuExtraction.findOneAndUpdate(
      { _id: job._id, status: 'review' }, { $set: { status: 'committing' } }, { new: true }
    ).lean();
    if (!claimed) {
      const now = await MenuExtraction.findById(job._id).select('status').lean();
      jobId = null;
      return res.status(409).json({ error: STATUS_CONFLICT[now?.status] || 'Job is not ready to commit' });
    }

    const rows = Array.isArray(bodyRows)
      ? annotateMatches(bodyRows, await MenuItem.find({ restaurantId: claimed.restaurantId }).select(CATALOG_FIELDS).lean())
      : await assembleRows(claimed);
    const blockers = commitBlockers(rows);
    if (blockers.noPrice || blockers.vegUnknown || blockers.duplicate) {
      await MenuExtraction.updateOne({ _id: claimed._id }, { $set: { status: 'review' } });
      jobId = null;
      return res.status(400).json({ error: 'Resolve rows with no price, unknown veg/non-veg or duplicates first', blockers });
    }

    const included = rows.filter((r) => r.include);
    const errors = [];
    const entries = [];
    for (const row of included) {
      const built = buildMenuItemPayload(rowToImportRow(row), claimed.restaurantId);
      if (built.error) errors.push({ rowId: row.rowId, message: built.error });
      // Belt and braces behind commitBlockers: a photo commit never creates a ₹0 item.
      else if (!(built.payload.price > 0)) errors.push({ rowId: row.rowId, message: 'valid price required' });
      else entries.push({ payload: built.payload, matchId: row.matchId || undefined });
    }

    const ci = await ConnectImport.create({
      restaurantId: claimed.restaurantId,
      posSource: 'photo',
      uploadedByUserId: req.user.id,
      files: claimed.files.map((f) => ({ name: f.name, size: f.size, sha256: f.sha256, entityType: 'menu', mime: f.mime })),
      status: 'ingesting',
    });
    await MenuExtraction.updateOne({ _id: claimed._id }, { $set: { 'commit.connectImportId': ci._id } });
    const result = await upsertMenuItemPayloads(claimed.restaurantId, entries, {
      mode: 'merge', importId: ci._id, originKind: 'photo', mergeUpdate: buildPhotoMergeUpdate,
    });
    await ConnectImport.updateOne({ _id: ci._id }, {
      $set: { status: errors.length ? 'completed_partial' : 'completed', completedAt: new Date(), 'counts.menuItemsIngested': result.created, 'counts.rowsFailed': errors.length },
    });

    const skipped = rows.length - included.length;
    await MenuExtraction.updateOne({ _id: claimed._id }, { $set: {
      status: 'committed',
      commit: {
        connectImportId: ci._id, created: result.created, updated: result.updated, skipped,
        committedAt: new Date(), committedBy: req.user.id, updatedSnapshots: result.updatedSnapshots,
      },
    } });
    jobId = null;
    await req.audit('menu_extraction.commit', 'restaurant', 'restaurant', claimed.restaurantId, null, { after: {
      jobId: claimed._id, created: result.created, updated: result.updated, skipped, errors: errors.length,
    } });
    res.json({ created: result.created, updated: result.updated, skipped, errors });
  } catch (err) {
    if (jobId) {
      const cur = await MenuExtraction.findById(jobId).select('restaurantId commit.connectImportId').lean().catch(() => null);
      await (cur ? discardPartialCommit(cur) : MenuExtraction.updateOne({ _id: jobId, status: 'committing' }, { $set: { status: 'review' } })).catch(() => {});
    }
    next(err);
  }
}

export async function undoJob(req, res, next) {
  let jobId = null;
  try {
    const job = await loadJob(req, res, 'status');
    if (!job) return;
    const claimed = await MenuExtraction.findOneAndUpdate(
      { _id: job._id, status: 'committed' }, { $set: { status: 'undoing' } }, { new: true }
    ).lean();
    if (!claimed) return res.status(409).json({ error: 'Only a committed import can be undone' });
    jobId = claimed._id;

    const importId = claimed.commit.connectImportId;
    const createdIds = await MenuItem.find({ 'dataOrigin.importId': importId }).distinct('_id');
    if (createdIds.length && await Order.exists({ restaurantId: claimed.restaurantId, 'items.menuItemId': { $in: createdIds } })) {
      await MenuExtraction.updateOne({ _id: jobId }, { $set: { status: 'committed' } });
      jobId = null;
      return res.status(409).json({ error: 'Orders already use items from this import — edit the menu by hand instead' });
    }

    await rollbackImport(importId);
    let restored = 0;
    // Reverse commit order: if one item was updated twice, the FIRST snapshot holds its
    // true pre-import values and must be applied last.
    for (const { menuItemId, before } of [...(claimed.commit.updatedSnapshots || [])].reverse()) {
      const r = await MenuItem.updateOne({ _id: menuItemId, restaurantId: claimed.restaurantId }, { $set: before });
      restored += r.matchedCount;
    }
    await ConnectImport.updateOne({ _id: importId }, { $set: { status: 'cancelled' } });
    await MenuExtraction.updateOne({ _id: jobId }, { $set: { status: 'undone' } });
    jobId = null;
    await req.audit('menu_extraction.undo', 'restaurant', 'restaurant', claimed.restaurantId, null, { after: {
      jobId: claimed._id, deleted: createdIds.length, restored,
    } });
    res.json({ deleted: createdIds.length, restored });
  } catch (err) {
    if (jobId) await MenuExtraction.updateOne({ _id: jobId, status: 'undoing' }, { $set: { status: 'committed' } }).catch(() => {});
    next(err);
  }
}
