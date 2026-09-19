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
import { queuePrintJob, buildEscPosRerouteStopped } from '../services/printer.service.js';
import { emitPrintResolved, emitRedirectChanged } from '../services/printAlerts.service.js';
import {
  activeRedirects,
  publicRedirect,
  eligibleTargets,
  endOfBusinessDay,
  invalidateRedirectCache,
  broadcastRedirectInvalidate,
  withRerouteHeader,
} from '../services/printRedirect.service.js';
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

/** Same fresh flag read, returning the doc (with `fields`) when on, else null. */
async function loadIfEnabled(restaurantId, fields) {
  const doc = await Restaurant.findById(restaurantId).select(`flags.printFailureAlerts ${fields}`).lean();
  return doc?.flags?.printFailureAlerts === true ? doc : null;
}

const PRINTING_OFF = {
  error: 'Printing is switched off in Settings → Printer, so nothing can be reprinted.',
  code: 'PRINTING_OFF',
};

/**
 * A printer key as the system stores it: agent keys and station keys are only
 * `trim().slice(0, 40)` on write (restaurant.controller.js), and area / Windows
 * printer names are free text — so "Main Kitchen" or "hall.2" are real keys.
 * Accept 1–40 characters after trim, no control characters, no '/'.
 * Returns the trimmed key, or null.
 */
function normKey(k) {
  if (typeof k !== 'string') return null;
  const t = k.trim();
  if (!t || t.length > 40) return null;
  if (/[\u0000-\u001f\u007f/]/.test(t)) return null;
  return t;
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
    const rdoc = await loadIfEnabled(restaurantId, 'printRedirects');
    if (!rdoc) return notEnabled(res);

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
    // Active reroutes ride along so a till opened mid-outage shows them at once.
    const redirects = activeRedirects(rdoc.printRedirects).map(publicRedirect);
    res.json({ jobs, agentConnected, redirects });
  } catch (err) {
    next(err);
  }
}

/**
 * Reprint each claimable job as a new PrintJob, once.
 *
 * Claimable: this restaurant's, FAILED or pending past STALE_PENDING_MS, not yet
 * reprinted or dismissed. The claim (`retriedAt: null` → now) comes first, so
 * two tills tapping at once print a ticket once. If no copy could be queued the
 * claim is released; once a copy IS queued the claim stays whatever happens to
 * the link write.
 *
 * `toKey` (reroute): the copy goes to that printer exactly — `skipRedirect`,
 * since staff chose it — and the original also records `reroutedTo`.
 * Emits `print:resolved` for what it reprinted (the callers checked the flag).
 *
 * @returns {Promise<{ done: number, skipped: number }>}
 */
async function reprintJobs(req, restaurantId, ids, { toKey } = {}) {
  const actor = actorId(req);
  let done = 0;
  let skipped = 0;
  const resolvedIds = [];
  for (const _id of ids) {
    const $set = { retriedAt: new Date() };
    if (actor) $set.retriedBy = actor;
    const staleBefore = new Date(Date.now() - STALE_PENDING_MS);
    // eslint-disable-next-line no-await-in-loop -- one ticket at a time, on purpose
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
      // eslint-disable-next-line no-await-in-loop
      const bytes = Buffer.from(claimed.payload, 'base64');
      copy = await queuePrintJob(restaurantId,
        // A rerouted copy says whose ticket it is. A job that was already
        // redirected carries that header in its payload — never stamp twice.
        toKey && !claimed.redirectedFrom ? withRerouteHeader(bytes, claimed.printerKey) : bytes,
        {
          type: claimed.type,
          printerKey: toKey || claimed.printerKey,
          label: claimed.label,
          ...(toKey ? { skipRedirect: true } : {}),
        });
    } catch (err) {
      // No copy was queued: release the claim so the job can be retried.
      console.error(`[printJobs] reprint of ${claimed._id} failed:`, err.message);
      // eslint-disable-next-line no-await-in-loop
      await PrintJob.updateOne(
        { _id: claimed._id, retryJobId: null },
        { $unset: { retriedAt: 1, retriedBy: 1 } }
      ).catch(() => {});
      skipped += 1;
      continue;
    }
    // The copy IS queued from here on, so the claim stays whatever happens to
    // the link write — releasing it would let a retap print the ticket twice.
    done += 1;
    resolvedIds.push(String(claimed._id));
    try {
      // eslint-disable-next-line no-await-in-loop
      await PrintJob.updateOne(
        { _id: claimed._id },
        { $set: { retryJobId: copy._id, ...(toKey ? { reroutedTo: toKey } : {}) } }
      );
    } catch (err) {
      console.error(`[printJobs] reprinted ${claimed._id} as ${copy._id} but could not link them:`, err.message);
    }
  }
  emitPrintResolved(req.app?.get?.('io'), restaurantId, resolvedIds);
  return { done, skipped };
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
    if (mode === 'none') return res.status(409).json(PRINTING_OFF);

    const out = await reprintJobs(req, restaurantId, parsed.ids);
    const retried = out.done;
    const skipped = parsed.invalid + out.skipped;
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

// ── Reroute a dead printer's tickets to a working one ─────────────────────
// Owner-approved 2026-09-19. The failed tickets can be sent to another printer
// now (reroute), and NEW tickets for the dead printer redirected there until
// staff tap Stop or the business day ends (print-redirects). All of it 404s
// while flags.printFailureAlerts is off.

const TARGET_FIELDS = 'printAgents.printerKeys printAgents.lastSeenAt printRedirects';

/** 409 body when `toKey` is not a printer staff may send to right now. */
const notATarget = (toKey) => ({
  error: `${toKey} is not printing right now (no connected print agent has it, or its last ticket did not print). Pick another printer.`,
  code: 'TARGET_NOT_WORKING',
});

/**
 * GET /restaurants/:restaurantId/print-jobs/targets?from=<key>
 * Printers staff may send `from`'s tickets to right now (see eligibleTargets).
 */
export async function listTargets(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const doc = await loadIfEnabled(restaurantId, TARGET_FIELDS);
    if (!doc) return notEnabled(res);
    const from = normKey(req.query.from);
    const targets = await eligibleTargets(doc, from, Date.now(), req.app?.get?.('io'));
    res.json({ targets });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/print-jobs/reroute  { jobIds: [...], toKey }
 *
 * Retry, but the copies go to `toKey`, which must be a working printer at
 * request time (else 409). Same claim, chunk cap and stale rules as retry.
 */
export async function rerouteJobs(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const doc = await loadIfEnabled(restaurantId, `settings.printerType ${TARGET_FIELDS}`);
    if (!doc) return notEnabled(res);
    const parsed = parseJobIds(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const toKey = normKey(req.body?.toKey);
    if (!toKey) return res.status(400).json({ error: 'toKey must be a printer key' });
    if ((doc.settings?.printerType || 'none') === 'none') return res.status(409).json(PRINTING_OFF);

    const targets = await eligibleTargets(doc, null, Date.now(), req.app?.get?.('io'));
    if (!targets.some((t) => t.printerKey === toKey)) return res.status(409).json(notATarget(toKey));

    const out = await reprintJobs(req, restaurantId, parsed.ids, { toKey });
    res.json({ rerouted: out.done, skipped: parsed.invalid + out.skipped });
  } catch (err) {
    next(err);
  }
}

/** Tell every till, and drop this process's cached copy at once. */
function redirectsChanged(req, restaurantId, list) {
  invalidateRedirectCache(restaurantId);
  // …and every other server process (cluster): a stale worker after Stop would
  // keep sending KOTs to the target printer nobody is watching any more.
  broadcastRedirectInvalidate(req.app?.get?.('io'), restaurantId);
  const redirects = activeRedirects(list).map(publicRedirect);
  emitRedirectChanged(req.app?.get?.('io'), restaurantId, redirects);
  return redirects;
}

/**
 * POST /restaurants/:restaurantId/print-redirects  { fromKey, toKey }
 *
 * From now until the end of the current business day, NEW tickets for
 * `fromKey` print on `toKey`. One redirect per printer (a new one replaces it),
 * and no chains: `toKey` may not itself be rerouted, and nothing may be
 * rerouted away from a printer that is receiving another's tickets.
 */
export async function setRedirect(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const fromKey = normKey(req.body?.fromKey);
    const toKey = normKey(req.body?.toKey);
    const actor = actorId(req);
    const io = req.app?.get?.('io');
    const outcome = await casRedirects(restaurantId, SET_FIELDS, async (doc) => {
      if (!fromKey || !toKey) return { status: 400, body: { error: 'fromKey and toKey must be printer keys' } };
      if (fromKey === toKey) return { status: 400, body: { error: 'A printer cannot be rerouted to itself' } };
      if ((doc.settings?.printerType || 'none') === 'none') return { status: 409, body: PRINTING_OFF };
      const now = Date.now();
      const others = activeRedirects(doc.printRedirects, now).filter((r) => r.fromKey !== fromKey);
      if (others.some((r) => r.fromKey === toKey)) {
        return { status: 409, body: { error: `${toKey} is itself being rerouted — pick a printer that is working.`, code: 'REDIRECT_CHAIN' } };
      }
      if (others.some((r) => r.toKey === fromKey)) {
        return { status: 409, body: { error: `${fromKey} is already receiving another printer's tickets — stop that reroute first.`, code: 'REDIRECT_CHAIN' } };
      }
      const targets = await eligibleTargets(doc, fromKey, now, io);
      if (!targets.some((t) => t.printerKey === toKey)) return { status: 409, body: notATarget(toKey) };
      const entry = { fromKey, toKey, setAt: new Date(now), expiresAt: endOfBusinessDay(doc, new Date(now)) };
      if (actor) entry.setBy = actor;
      return { list: [...others, entry] };
    });
    if (outcome.notEnabled) return notEnabled(res);
    if (outcome.status) return res.status(outcome.status).json(outcome.body);
    res.json({ redirects: redirectsChanged(req, restaurantId, outcome.list) });
  } catch (err) {
    next(err);
  }
}

const SET_FIELDS = `printRedirectsRev settings.printerType settings.timezone settings.businessDayStart ${TARGET_FIELDS}`;
const MAX_CAS_ATTEMPTS = 3;

/**
 * Read → decide → write the reroute list, as a compare-and-set on
 * `printRedirectsRev`, so two tills changing reroutes at the same moment cannot
 * lose one. On a lost race the decision (including the chain checks) is re-run
 * on a fresh read, up to three times, then 409 REDIRECT_CONFLICT.
 *
 * `decide(doc)` returns `{ list }` to write, `{ unchanged: true }` to write
 * nothing, or `{ status, body }` to refuse.
 */
async function casRedirects(restaurantId, fields, decide) {
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const doc = await loadIfEnabled(restaurantId, fields);
    if (!doc) return { notEnabled: true };
    // eslint-disable-next-line no-await-in-loop
    const decision = await decide(doc);
    if (decision.status || decision.unchanged) return { ...decision, doc };
    const rev = Number(doc.printRedirectsRev) || 0;
    // A doc from before this field existed has no rev: match that as 0.
    const revFilter = rev ? { printRedirectsRev: rev } : { printRedirectsRev: { $in: [0, null] } };
    // eslint-disable-next-line no-await-in-loop
    const r = await Restaurant.updateOne(
      { _id: restaurantId, ...revFilter },
      { $set: { printRedirects: decision.list }, $inc: { printRedirectsRev: 1 } }
    );
    if (r.matchedCount) return { list: decision.list, doc };
  }
  return {
    status: 409,
    body: { error: 'Another till just changed the reroutes. Try again.', code: 'REDIRECT_CONFLICT' },
  };
}

/**
 * DELETE /restaurants/:restaurantId/print-redirects/:fromKey
 *
 * Stop rerouting: new tickets go back to `fromKey` at once. If a redirect was
 * actually removed, one test slip is sent to `fromKey` so staff can see it is
 * printing again: "REROUTING STOPPED — <printer> is back in use", built with
 * the receipt ESC/POS helpers, with no order content a kitchen could cook from.
 */
export async function clearRedirect(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const fromKey = normKey(req.params.fromKey);
    const outcome = await casRedirects(restaurantId, 'printRedirectsRev settings printRedirects', async (doc) => {
      if (!fromKey) return { status: 400, body: { error: 'Invalid printer key' } };
      const current = activeRedirects(doc.printRedirects);
      // Nothing to stop: no write, no event, no slip.
      if (!current.some((r) => r.fromKey === fromKey)) return { unchanged: true, list: current };
      return { list: current.filter((r) => r.fromKey !== fromKey) };
    });
    if (outcome.notEnabled) return notEnabled(res);
    if (outcome.status) return res.status(outcome.status).json(outcome.body);
    if (outcome.unchanged) {
      return res.json({ redirects: outcome.list.map(publicRedirect), testTicket: false });
    }
    const redirects = redirectsChanged(req, restaurantId, outcome.list);

    let testTicket = false;
    if ((outcome.doc.settings?.printerType || 'none') !== 'none') {
      try {
        await queuePrintJob(restaurantId, buildEscPosRerouteStopped(outcome.doc, fromKey), {
          type: fromKey === 'kot' || fromKey.startsWith('kot-') ? 'kot' : 'receipt',
          printerKey: fromKey,
          label: 'Printer check — rerouting stopped',
          skipRedirect: true,
        });
        testTicket = true;
      } catch (err) {
        console.error('[printJobs] rerouting stopped, but the test slip could not be queued:', err.message);
      }
    }
    res.json({ redirects, testTicket });
  } catch (err) {
    next(err);
  }
}
