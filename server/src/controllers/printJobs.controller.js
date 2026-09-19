/**
 * Failed-print alerts: list, reprint and dismiss the tickets that did not print.
 *
 * Behind `flags.printFailureAlerts` — while it is off every endpoint here
 * answers 404 and writes nothing. Printing itself never goes through this file:
 * a reprint is a NEW PrintJob queued through `queuePrintJob`, so it takes the
 * same single-agent routing as any other ticket. The original job is stamped
 * (`retriedAt/By`, `retryJobId`, or `dismissedAt/By`) and its `status` is never
 * rewritten — it stays the record of what the printer actually did.
 *
 * Plan: docs/superpowers/plans/2026-09-19-print-failure-alert.md
 */
import mongoose from 'mongoose';
import PrintJob from '../models/PrintJob.js';
import Restaurant from '../models/Restaurant.js';
import { queuePrintJob } from '../services/printer.service.js';
import { emitPrintResolved } from '../services/printAlerts.service.js';
import { agentRoom } from '../sockets/rooms.js';

const HOUR = 60 * 60 * 1000;
const DEFAULT_HOURS = 12;
/** Failed jobs are TTL-deleted 24 h after they fail, so a wider window finds nothing more. */
const MAX_HOURS = 24;
/** A pending job younger than this is just in flight, not stuck. */
const STUCK_PENDING_MS = 2 * 60 * 1000;
/**
 * A pending job older than this will never print on its own: the agent
 * connect handler (sockets/order.socket.js) replays only pending jobs created
 * in the last 30 minutes, and nothing else ever re-sends one. Ten minutes of
 * margin past that window: a job we call stale can never be replayed again,
 * AND an agent that was handed it by a replay just before the window closed has
 * had time to finish its batch (the Android agent prints one job at a time,
 * and a failing Bluetooth attempt can take 5-30 s). That is what makes
 * reprinting it safe. Still well inside the 60-min pending TTL. Pinned by
 * sockets/printFailureAlerts.test.js ("replay window").
 */
export const STALE_PENDING_MS = 40 * 60 * 1000;
const MAX_IDS = 200;
const LIST_LIMIT = 500;

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * Fresh read, not the emitters' 30 s cache: an owner who just switched the flag
 * off must see the endpoints close at once.
 */
async function alertsEnabled(restaurantId) {
  const doc = await Restaurant.findById(restaurantId).select('flags.printFailureAlerts').lean();
  return doc?.flags?.printFailureAlerts === true;
}

const notEnabled = (res) => res.status(404).json({ error: 'Print failure alerts are not enabled for this restaurant' });

/**
 * `{ jobIds: [...] }` → de-duplicated valid ObjectIds plus a count of junk ones.
 * Returns `{ error }` for a body that is not a usable list.
 */
function parseJobIds(body) {
  const raw = body?.jobIds;
  if (!Array.isArray(raw)) return { error: 'jobIds must be an array' };
  if (raw.length > MAX_IDS) return { error: `At most ${MAX_IDS} jobIds per request` };
  const seen = new Set();
  const ids = [];
  let invalid = 0;
  for (const v of raw) {
    const s = typeof v === 'string' ? v : String(v ?? '');
    if (!mongoose.Types.ObjectId.isValid(s) || !/^[0-9a-fA-F]{24}$/.test(s)) { invalid += 1; continue; }
    if (seen.has(s)) continue;
    seen.add(s);
    ids.push(new mongoose.Types.ObjectId(s));
  }
  return { ids, invalid };
}

/** The acting user's id as an ObjectId, when it is one. */
function actorId(req) {
  const id = req.user?.id;
  return id && mongoose.Types.ObjectId.isValid(String(id)) ? new mongoose.Types.ObjectId(String(id)) : undefined;
}

/** Neither reprinted nor dismissed. `null` also matches a missing field. */
const UNRESOLVED = { retriedAt: null, dismissedAt: null };

/**
 * Is any print agent of this restaurant connected right now? A read of the
 * socket layer only (works across cluster nodes through the adapter). `null`
 * when it cannot be told — no io in this process, or the adapter failed.
 */
async function anyAgentConnected(req, restaurantId) {
  const io = req.app?.get?.('io');
  if (!io?.in) return null;
  try {
    const sockets = await io.in(agentRoom(restaurantId)).fetchSockets();
    return sockets.length > 0;
  } catch {
    return null;
  }
}

/**
 * GET /restaurants/:restaurantId/print-jobs/unresolved?hours=12
 *
 * Failed jobs, plus pending jobs older than two minutes (queued with no agent to
 * take them, or never acked), created within the window and neither reprinted
 * nor dismissed. Never returns `payload` — that is the whole bill.
 */
export async function listUnresolved(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!(await alertsEnabled(restaurantId))) return notEnabled(res);

    const asked = Number(req.query.hours);
    const hours = Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_HOURS) : DEFAULT_HOURS;
    const now = Date.now();
    const since = new Date(now - hours * HOUR);
    const stuckBefore = new Date(now - STUCK_PENDING_MS);
    const rid = new mongoose.Types.ObjectId(restaurantId);

    // Two equality-on-status branches so each one walks the existing
    // { restaurantId, status, createdAt } index.
    const docs = await PrintJob.find({
      $or: [
        { restaurantId: rid, status: 'failed', createdAt: { $gte: since }, ...UNRESOLVED },
        { restaurantId: rid, status: 'pending', createdAt: { $gte: since, $lt: stuckBefore }, ...UNRESOLVED },
      ],
    })
      .select('printerKey type label status failReason agentAcked.errorMessage createdAt')
      .sort({ createdAt: -1 })
      .limit(LIST_LIMIT)
      .lean();

    const agentConnected = docs.some((d) => d.status === 'pending')
      ? await anyAgentConnected(req, restaurantId)
      : null;
    const staleBefore = now - STALE_PENDING_MS;

    // reason:
    //   failed      — the agent reported an error
    //   stale       — pending past the replay window: will NOT print on its own
    //   unconfirmed — pending, an agent IS connected, no ack yet
    //   no_agent    — pending, no agent connected (it prints when one reconnects)
    const jobs = docs.map((d) => {
      let reason = 'failed';
      let error = d.agentAcked?.errorMessage || d.failReason || 'print error';
      if (d.status === 'pending') {
        if (new Date(d.createdAt).getTime() < staleBefore) {
          reason = 'stale';
          error = 'Not printed, and past the automatic resend window';
        } else if (agentConnected) {
          reason = 'unconfirmed';
          error = 'Sent to the print agent, not confirmed';
        } else {
          reason = 'no_agent';
          error = 'No print agent connected';
        }
      }
      return {
        jobId: String(d._id),
        printerKey: d.printerKey || 'bill',
        type: d.type || 'receipt',
        label: d.label || null,
        error,
        status: d.status,
        reason,
        createdAt: d.createdAt,
      };
    });
    res.json({ jobs, agentConnected });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/print-jobs/retry  { jobIds: [...] }
 *
 * For each unresolved job of this restaurant that FAILED, or that is pending
 * past the replay window (STALE_PENDING_MS — it will never print on its own):
 * claim it with a conditional update on `retriedAt: null` first — so two staff
 * tapping Reprint at once print it once — then queue a copy through
 * `queuePrintJob` and link it.
 *
 * Younger pending jobs are skipped on purpose: one still waiting for an agent
 * prints on its own when the agent reconnects, and a copy would print it twice.
 *
 * 409 only when printing is switched off (`printerType: 'none'`) — the same
 * guard as the manual reprint (order.controller.js printOrderEscpos) and every
 * automatic print path. A bluetooth/browser_print store with a paired agent
 * still sends every ticket through that agent, so it reprints through it too.
 */
export async function retryJobs(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!(await alertsEnabled(restaurantId))) return notEnabled(res);
    const parsed = parseJobIds(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const r = await Restaurant.findById(restaurantId).select('settings.printerType').lean();
    const mode = r?.settings?.printerType || 'none';
    if (mode === 'none') {
      return res.status(409).json({
        error: 'Printing is switched off in Settings → Printer, so nothing can be reprinted.',
        code: 'PRINTING_OFF',
      });
    }

    const actor = actorId(req);
    let retried = 0;
    let skipped = parsed.invalid;
    const resolvedIds = [];
    for (const _id of parsed.ids) {
      const $set = { retriedAt: new Date() };
      if (actor) $set.retriedBy = actor;
      const staleBefore = new Date(Date.now() - STALE_PENDING_MS);
      const claimed = await PrintJob.findOneAndUpdate(
        {
          _id,
          restaurantId,
          $or: [{ status: 'failed' }, { status: 'pending', createdAt: { $lt: staleBefore } }],
          ...UNRESOLVED,
        },
        { $set },
        { new: true }
      ).lean();
      if (!claimed) { skipped += 1; continue; }
      let copy;
      try {
        copy = await queuePrintJob(restaurantId, Buffer.from(claimed.payload, 'base64'), {
          type: claimed.type,
          printerKey: claimed.printerKey,
          label: claimed.label,
        });
      } catch (err) {
        // No copy was queued: release the claim so the job can be retried.
        console.error(`[printJobs] reprint of ${claimed._id} failed:`, err.message);
        await PrintJob.updateOne(
          { _id: claimed._id, retryJobId: null },
          { $unset: { retriedAt: 1, retriedBy: 1 } }
        ).catch(() => {});
        skipped += 1;
        continue;
      }
      // The copy IS queued from here on, so the claim stays whatever happens to
      // the link write — releasing it would let a retap print the ticket twice.
      retried += 1;
      resolvedIds.push(String(claimed._id));
      try {
        await PrintJob.updateOne({ _id: claimed._id }, { $set: { retryJobId: copy._id } });
      } catch (err) {
        console.error(`[printJobs] reprinted ${claimed._id} as ${copy._id} but could not link them:`, err.message);
      }
    }
    // The flag was just checked (fresh read above), so tell every till.
    emitPrintResolved(req.app?.get?.('io'), restaurantId, resolvedIds);
    res.json({ retried, skipped });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/print-jobs/dismiss  { jobIds: [...] }
 *
 * "We dealt with it" — stamps `dismissedAt/By` so the job leaves the banner.
 */
export async function dismissJobs(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!(await alertsEnabled(restaurantId))) return notEnabled(res);
    const parsed = parseJobIds(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    if (!parsed.ids.length) return res.json({ dismissed: 0 });

    const at = new Date();
    const $set = { dismissedAt: at };
    const actor = actorId(req);
    if (actor) $set.dismissedBy = actor;
    const result = await PrintJob.updateMany(
      { _id: { $in: parsed.ids }, restaurantId, status: { $in: ['failed', 'pending'] }, ...UNRESOLVED },
      { $set }
    );
    const dismissed = result.modifiedCount || 0;
    if (dismissed) {
      // Exactly the ids this call stamped (same timestamp), for the other tills.
      const mine = await PrintJob.find({ _id: { $in: parsed.ids }, restaurantId, dismissedAt: at })
        .select('_id').lean();
      emitPrintResolved(req.app?.get?.('io'), restaurantId, mine.map((d) => String(d._id)));
    }
    res.json({ dismissed });
  } catch (err) {
    next(err);
  }
}
