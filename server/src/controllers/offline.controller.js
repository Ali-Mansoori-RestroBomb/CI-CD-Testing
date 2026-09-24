import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import OfflineOpAudit from '../models/OfflineOpAudit.js';
import { isTerminalOpError } from '../utils/offlineTerminal.js';
import { createManualOrder, settleCounterOrder, cancelOrder } from './order.controller.js';
import { markBillDone, transferSession } from './table.controller.js';

/**
 * Labels handed to offline-capable devices, in order. Skips I and O so a label can be
 * read off a printed slip without being confused with 1 and 0.
 */
const DEVICE_LABELS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('');

/** The label after the highest one already taken; wraps to A1, B1… past 24 devices. */
function nextLabel(taken) {
  for (const l of DEVICE_LABELS) if (!taken.has(l)) return l;
  for (let n = 1; n < 100; n += 1) {
    for (const l of DEVICE_LABELS) {
      const candidate = `${l}${n}`;
      if (!taken.has(candidate)) return candidate;
    }
  }
  return 'ZZ';
}

/**
 * POST /restaurants/:rid/offline/device
 *
 * Register a device for offline punching and give it a short label (A, B, C…). The
 * label prefixes the reference an offline order carries — "A-3" — which is what prints
 * on the offline KOT and counter bill.
 *
 * This REPLACES the old lease dispenser. A lease reserved contiguous blocks of order,
 * token and invoice numbers by advancing the live counters, so reserving 200 tokens
 * moved the day's first customer to #201 and permanently inflated the ORD sequence.
 * A label reserves nothing: it is an identity, it never expires, and re-registering the
 * same deviceId is idempotent and returns the same letter.
 *
 * Numbers are assigned server-side at replay, from the live sequence.
 */
export async function registerOfflineDevice(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const deviceId = String(req.body?.deviceId || '').slice(0, 100);
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const restaurant = await Restaurant.findById(restaurantId).select('offlineDevices').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const devices = Array.isArray(restaurant.offlineDevices) ? restaurant.offlineDevices : [];
    const existing = devices.find((d) => d.deviceId === deviceId);
    if (existing) {
      await Restaurant.updateOne(
        { _id: restaurantId, 'offlineDevices.deviceId': deviceId },
        { $set: { 'offlineDevices.$.lastSeenAt': new Date() } },
      );
      return res.json({ deviceId, label: existing.label });
    }

    const label = nextLabel(new Set(devices.map((d) => d.label)));
    // Guard the race between two first-time registrations: the filter only matches while
    // this device is still absent, so a concurrent duplicate insert cannot happen. If it
    // lost the race the device now exists, so re-read and return whatever it was given.
    const updated = await Restaurant.findOneAndUpdate(
      { _id: restaurantId, 'offlineDevices.deviceId': { $ne: deviceId } },
      { $push: { offlineDevices: { deviceId, label, registeredAt: new Date(), lastSeenAt: new Date() } } },
      { new: true },
    ).select('offlineDevices').lean();

    const mine = (updated?.offlineDevices || devices).find((d) => d.deviceId === deviceId);
    if (mine) return res.status(201).json({ deviceId, label: mine.label });

    const reread = await Restaurant.findById(restaurantId).select('offlineDevices').lean();
    const found = (reread?.offlineDevices || []).find((d) => d.deviceId === deviceId);
    return res.json({ deviceId, label: found?.label || label });
  } catch (err) { next(err); }
}

/**
 * Invoke an existing controller with a synthetic req/res so replay reuses the real
 * write path (no parallel logic). Returns { code, body }.
 */
async function invokeController(controller, parentReq, restaurantId, body, extraParams = {}) {
  const io = parentReq.app?.get?.('io');
  const fakeReq = {
    user: parentReq.user,
    params: { restaurantId, ...extraParams },
    body,
    query: {},
    app: { get: (k) => (k === 'io' ? io : undefined) },
    _offlineReplay: true,
  };
  let captured = null;
  let thrown = null;
  const fakeRes = {
    _code: 200,
    status(c) { this._code = c; return this; },
    json(b) { captured = { code: this._code || 200, body: b }; return this; },
  };
  await controller(fakeReq, fakeRes, (e) => { thrown = e; });
  if (thrown) throw thrown;
  return captured || { code: 500, body: { error: 'no response' } };
}

/**
 * A dispatched controller sees `parentReq.user` as-is — this function no longer
 * decides who the actor is. That decision moved to `replayOpsFor`'s loop, ONE
 * call site, because whether an op's own `staffId`/`staffRole` may override the
 * caller's real identity depends on WHICH ROUTE the batch arrived through, not
 * on anything in the op itself. Inferring trust from the data (whether the
 * fields were merely PRESENT) was exactly the bug this used to have: the direct
 * staff replay route, `POST /restaurants/:rid/offline/replay`, passes
 * `req.body.ops` through with no sanitisation, and is reachable by any
 * owner/manager/supervisor/captain JWT — so a captain could add
 * `staffId`/`staffRole: 'owner'` to an op in their OWN batch and be elevated to
 * whatever they claimed, bypassing `createManualOrder`'s open-item gate ("a
 * field where you type your own price is how a POS gets robbed"). See
 * `replayOpsFor` for where the trust decision is actually made now.
 */
async function dispatchOp(parentReq, restaurantId, op) {
  const req = parentReq;

  if (op.opType === 'create_order') {
    const body = {
      ...op.payload,
      _offline: {
        clientOpId: op.clientOpId,
        deviceId: op.deviceId,
        // The device's own label for this order ("A-3") — what printed on its KOT.
        // orderNumber/tokenNumber are deliberately NOT taken from the device any more:
        // the pre-save hook assigns them here, from the live sequence.
        ref: op.ref,
        clientTs: op.clientTs,
      },
    };
    const { code, body: resBody } = await invokeController(createManualOrder, req, restaurantId, body);
    if (code >= 400) throw new Error(resBody?.error || `create failed (${code})`);
    return { refId: resBody._id, orderNumber: resBody.orderNumber };
  }

  // settle / cancel target an order that may still be an offline create (tmp-<createClientOpId>).
  if (op.opType === 'settle' || op.opType === 'cancel') {
    const ref = op.targetOrderId;
    let target = null;
    if (ref && String(ref).startsWith('tmp-')) {
      target = await Order.findOne({ restaurantId, 'offline.clientOpId': String(ref).slice(4) }).select('_id orderNumber').lean();
    } else if (ref) {
      target = await Order.findOne({ restaurantId, _id: ref }).select('_id orderNumber').lean();
    }
    if (!target) throw new Error(`${op.opType}: target order not found`);
    const controller = op.opType === 'settle' ? settleCounterOrder : cancelOrder;
    const { code, body: resBody } = await invokeController(controller, req, restaurantId, op.payload || {}, { orderId: String(target._id) });
    if (code >= 400) throw new Error(resBody?.error || `${op.opType} failed (${code})`);
    return { refId: target._id, orderNumber: target.orderNumber };
  }

  // dine-in session settle → markBillDone (keyed by tableId; session was created by the
  // replayed create_order rounds earlier in the batch). Uses the device's leased invoice #.
  if (op.opType === 'bill_done') {
    if (!op.tableId) throw new Error('bill_done: missing tableId');
    // No leased invoice number: the GST invoice is built here, server-side, so it takes
    // the next number from the live series. Nothing was printed offline that carries one —
    // a dine-in "Settle & print" during an outage queues the op and prints on reconnect.
    const body = { ...(op.payload || {}) };
    const { code, body: resBody } = await invokeController(markBillDone, req, restaurantId, body, { tableId: String(op.tableId) });
    if (code >= 400) throw new Error(resBody?.error || `bill_done failed (${code})`);
    return { refId: resBody?.session?._id || null, orderNumber: null };
  }

  // move an open session to another table (no numbers; naturally idempotent).
  if (op.opType === 'transfer_session') {
    if (!op.tableId || !op.targetTableId) throw new Error('transfer_session: missing table ids');
    const { code, body: resBody } = await invokeController(transferSession, req, restaurantId, { targetTableId: String(op.targetTableId) }, { tableId: String(op.tableId) });
    if (code >= 400) throw new Error(resBody?.error || `transfer_session failed (${code})`);
    return { refId: resBody?.session?._id || null, orderNumber: null };
  }

  throw new Error(`unsupported opType: ${op.opType}`);
}

/**
 * Did this op fail only because what it asked for is already true?
 *
 * A replayed op is a statement of intent from a device that was offline, and
 * intent can be satisfied while it waits. "Close the bill on table 7" against a
 * table with no open session is the desired end state, not a failure — the till
 * closed it in the meantime. Calling that failed dead-letters the op and puts
 * "N actions on this device could not be saved" in front of staff, over work
 * that was never lost.
 *
 * Deliberately narrow. Only close-the-bill is idempotent this way: its goal is
 * an end state that either holds or does not. A rejection that turns on
 * authority or payload (a cancel needing a password) is a real refusal and must
 * keep surfacing, and a create is guarded separately by the clientOpId index —
 * never treat one as already-done, or a genuinely lost order goes quiet.
 */
function isAlreadySatisfied(op, err) {
  if (op?.opType !== 'bill_done') return false;
  return /no open session for this table/i.test(String(err?.message ?? err));
}

/**
 * Write this attempt's outcome over any earlier one for the same op.
 *
 * The row is unique on (restaurantId, clientOpId) and is the only memory of what
 * happened to an op, so a retry must overwrite it rather than insert beside it.
 * A `create` here throws a duplicate-key error on every retried op and leaves the
 * previous verdict — including a stale `terminal: false` — standing.
 */
async function recordOutcome(restaurantId, clientOpId, fields) {
  await OfflineOpAudit.updateOne(
    { restaurantId, clientOpId },
    { $set: { ...fields, appliedAt: new Date() } },
    { upsert: true },
  ).catch(() => {});
}

/**
 * Idempotent op-log replay, shared by every caller of it.
 *
 * Dedupes by (restaurantId, clientOpId) via OfflineOpAudit and the Order
 * offline.clientOpId unique index; dispatches each op to the existing controller.
 * Safe to retry indefinitely.
 *
 * `req` only needs to carry what `dispatchOp`/`invokeController` read off it —
 * `req.user` (the actor the dispatched controllers act as) and `req.app` (for the
 * `io` handle). Callers differ in how they authenticate and what `req.user` they
 * construct; everything past that point is this one function, not a copy of it —
 * a second implementation of replay is the one change that could reintroduce
 * duplicate orders, which is the failure this whole design exists to prevent.
 *
 * `ops` defaults to `req.body?.ops` — the shape both the staff replay route and the
 * hub's own drain send. `hubRecovery.controller.js` is a third caller: it parses ops
 * out of an uploaded file rather than a JSON body, so it passes the array directly
 * instead of faking one onto `req.body`.
 *
 * `resolveActor` — omitted unless a caller explicitly supplies it — names the
 * actor for THAT op. This function no longer reads `op.staffId`/`op.staffRole`
 * itself, and must not be changed back to: whether an op may name its own actor
 * depends on how the batch was authenticated, which only the CALLER knows.
 * `hubReplay.controller.js` supplies one built from the database roster (the
 * agent token there is a device credential that must never confer a person's
 * identity — see that file); `hubRecovery.controller.js` supplies one for its
 * owner-only upload. Whatever it returns is used BOTH for the dispatched write
 * and for the `OfflineOpAudit` row, so there is exactly one notion of "who did
 * this," never two that could disagree — and if it returns nothing the op is
 * refused rather than falling back to a placeholder.
 *
 * The direct staff route (`replayOps` below) omits it, so any `staffId`/
 * `staffRole` a client puts on an op there is silently ignored — never trusted,
 * and never a reason to refuse the op (refusing would let one client break
 * someone ELSE's replay batch just by adding junk fields to their own op).
 * Ignoring it falls back to `req.user`, the real, JWT-authenticated caller —
 * exactly right for this route, since that IS the actual actor.
 */
export async function replayOpsFor(req, restaurantId, ops = req.body?.ops, { resolveActor = null } = {}) {
  const list = Array.isArray(ops) ? ops : [];
  const results = [];
  for (const op of list) {
    const clientOpId = op?.clientOpId;
    if (!clientOpId || !op?.opType) {
      results.push({ clientOpId: clientOpId || null, status: 'error', error: 'missing clientOpId/opType' });
      continue;
    }
    /**
     * Short-circuit only on an answer that can never change: an op already
     * applied, and a rejection that can never succeed.
     *
     * Any prior row used to end the replay here, which meant the guard against
     * a double-apply also blocked the FIRST apply. A `terminal: false` row says
     * the opposite — this failed on infrastructure and CAN succeed — and we
     * were ignoring our own classification. On 2026-08-23 a 33-minute database
     * outage left six real punches with exactly that row: no order, and no way
     * back through the API for as long as the row existed.
     */
    const prior = await OfflineOpAudit.findOne({ restaurantId, clientOpId }).lean();
    if (prior?.status === 'applied') {
      results.push({
        clientOpId,
        status: 'duplicate',
        serverId: prior.resultRefId || null,
        orderNumber: prior.resultOrderNumber || null,
      });
      continue;
    }
    if (prior?.terminal === true) {
      results.push({ clientOpId, status: 'failed', error: prior.error || undefined, terminal: true });
      continue;
    }
    /**
     * Resolve the REAL actor for THIS op — ONCE, here, and use the SAME
     * resolved object for both the dispatched write below and the audit row.
     * Two different notions of "who did this" (one for the write, another for
     * the log) is exactly how the previous version of this fix let the write
     * see the real caller while the audit row still recorded whatever the op
     * claimed.
     *
     * Per-op attribution comes from the caller's `resolveActor` (opt-in per
     * caller — see this function's own doc comment above), never from fields on
     * the op. With no resolver the actor is `req.user` unchanged, which for the
     * direct staff replay route IS the real, JWT-authenticated caller already.
     *
     * A resolver that returns nothing is a refusal, not a licence to fall back:
     * dispatching under `req.user` there would attribute someone else's punch to
     * whoever the route happened to authenticate — on hub replay, a placeholder
     * carrying no role at all.
     */
    let actorUser = req.user;
    if (resolveActor) {
      actorUser = resolveActor(op);
      if (!actorUser) {
        results.push({ clientOpId, status: 'error', error: 'this op has no resolved actor' });
        continue;
      }
    }
    const reqForOp = { ...req, user: actorUser };

    try {
      const out = await dispatchOp(reqForOp, restaurantId, op);
      // upsert, not create: a retry of an earlier failure already has a row,
      // and leaving it saying 'failed' would re-send the op on every reconnect.
      await recordOutcome(restaurantId, clientOpId, {
        opType: op.opType, status: 'applied',
        resultRefId: out.refId, resultOrderNumber: out.orderNumber, clientTs: op.clientTs,
        error: '', terminal: false,
        staffId: actorUser?.id || null, staffRole: actorUser?.role || null,
      });
      results.push({ clientOpId, status: 'applied', serverId: out.refId, orderNumber: out.orderNumber });
    } catch (err) {
      // Partial-apply guard: if the order already exists by clientOpId, it's a duplicate.
      const existing = await Order.findOne({ restaurantId, 'offline.clientOpId': clientOpId })
        .select('_id orderNumber').lean();
      if (existing) {
        await OfflineOpAudit.updateOne(
          { restaurantId, clientOpId },
          { $setOnInsert: {
            opType: op.opType, status: 'applied', resultRefId: existing._id, resultOrderNumber: existing.orderNumber,
            clientTs: op.clientTs, staffId: actorUser?.id || null, staffRole: actorUser?.role || null,
          } },
          { upsert: true },
        ).catch(() => {});
        results.push({ clientOpId, status: 'duplicate', serverId: existing._id, orderNumber: existing.orderNumber });
      } else if (isAlreadySatisfied(op, err)) {
        // The op asked for an end state that already holds. Closing a bill on
        // a table with no open session is not a failure — it is the very thing
        // the op wanted, done already (usually by the till while this device
        // was offline). Reporting it as failed dead-letters the op and raises
        // "N actions could not be saved" on the device, sending staff to
        // support over work that was never lost. Live at Jalaram: five of six
        // stuck actions were exactly this.
        await recordOutcome(restaurantId, clientOpId, {
          opType: op.opType, status: 'applied', clientTs: op.clientTs, error: '', terminal: false,
          staffId: actorUser?.id || null, staffRole: actorUser?.role || null,
        });
        results.push({ clientOpId, status: 'duplicate' });
      } else {
        // Tell the client whether retrying is pointless. Without this every
        // failure is retried for ever, and a queued op keeps overriding the
        // spot map long after it can possibly apply.
        const terminal = isTerminalOpError(err);
        const message = String(err?.message || err);
        await recordOutcome(restaurantId, clientOpId, {
          opType: op.opType, status: 'failed',
          error: message, terminal, tableId: op.tableId || null, clientTs: op.clientTs,
          staffId: actorUser?.id || null, staffRole: actorUser?.role || null,
        });
        results.push({ clientOpId, status: 'failed', error: message, terminal });
      }
    }
  }
  return results;
}

/**
 * POST /restaurants/:rid/offline/replay  { ops: [...] }
 * Thin wrapper: authenticates via the staff JWT (already resolved onto req.user by
 * the route's middleware) and hands off to the shared replayOpsFor.
 */
export async function replayOps(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const results = await replayOpsFor(req, restaurantId);
    res.json({ results });
  } catch (err) { next(err); }
}
