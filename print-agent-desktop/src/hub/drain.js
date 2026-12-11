// print-agent-desktop/src/hub/drain.js

/**
 * Default cap on ops per batch. A secondary, soft bound for the common case (many
 * small counter punches) — see `DEFAULT_MAX_BATCH_BYTES` below for the cap that
 * actually guarantees a request stays deliverable.
 */
const DEFAULT_BATCH_SIZE = 100;

/**
 * Hard cap on a batch's SERIALISED byte size, independent of op count.
 *
 * server/src/app.js parses every request body through a global
 * express.json({ limit: '1mb' }) BEFORE any route — including this one's own,
 * larger express.json({ limit: '5mb' }) on the hub-replay route
 * (server/src/routes/pairing.routes.js) — ever runs. So the real ceiling a drain
 * request must stay under is 1MB, not 5MB, no matter what the route itself
 * declares.
 *
 * A cap on op COUNT alone cannot guarantee that. A shift with a few dozen large
 * dine-in orders (many items, several modifiers each, full-length instructions)
 * weighs far more than one with hundreds of small counter punches, so a
 * fixed-count batch can still exceed 1MB. Worse, because `batchSize` is a
 * constant, the SAME oversized batch would 413 again on every retry — a drain
 * stuck at that boundary for ever, never shrinking, since a rejected batch is
 * never re-split and tried again. Capping by measured byte size, not a proxy for
 * it, is the guard that cannot be defeated by an unusually rich order.
 *
 * The number itself: a realistic order op (several items, a couple of
 * modifiers, some notes) serialises to a few KB. A deliberately loaded one (25
 * items, 4 modifiers each, max-length instructions on every line) serialises to
 * roughly 18KB — see hubDrain.test.js's "every batch stays comfortably under the
 * 1MB..." test, which drives real batching with fixtures at that size. At 700KB,
 * even a run of orders that heavy still fits dozens per batch while leaving
 * ~300KB (~30%) of headroom under the 1MB ceiling for the request's own JSON
 * wrapper and whatever the next larger order turns out to weigh.
 *
 * If a batch keeps 413ing and the fix seems to be "raise the limit": raise
 * `maxBatchBytes`, not `batchSize` — op count was never the real guard — and
 * keep real headroom under 1MB. That global limit lives in server/src/app.js and
 * is not this file's to change; if it ever needs to move, this margin has to
 * move with it.
 *
 * Residual case this batching does NOT defend against: a SINGLE op whose own
 * serialised size already exceeds the cap would still be sent alone and still
 * 413 forever, since a batch always contains at least one op (see
 * `makeBatches` below). In practice this is bounded from the other end: the
 * hub's own intake, `POST /hub/ops` (print-agent-desktop/src/hub/api.js), runs
 * `express.json({ limit: '1mb' })` — an op this large could never have been
 * accepted onto the log in the first place. Not a hard guarantee (the drain
 * request wraps the op in `{"ops":[...]}`, a few bytes of overhead an op
 * accepted right at the 1MB edge would not have paid), but it is why this case
 * is a theoretical residual rather than a real one worth engineering around
 * here.
 */
const DEFAULT_MAX_BATCH_BYTES = 700_000;

/**
 * Group ops into batches, each bounded by BOTH an op-count cap and a serialised
 * byte-size cap — whichever is hit first ends the current batch. Always makes
 * forward progress: a batch always gets at least one op, even one whose own
 * serialised size already exceeds `maxBatchBytes` (the best that can be done for
 * a single pathologically large op without splitting an order itself, which is
 * not this layer's job — see stockMutator/opLog: the hub stores and forwards a
 * finished op, it does not rewrite one).
 */
function makeBatches(ops, batchSize, maxBatchBytes) {
  const batches = [];
  let current = [];
  let currentBytes = 2; // "[]"

  for (const op of ops) {
    const opBytes = Buffer.byteLength(JSON.stringify(op)) + 1; // +1 for the joining comma
    const hitCount = current.length >= batchSize;
    const hitBytes = current.length > 0 && currentBytes + opBytes > maxBatchBytes;
    if (hitCount || hitBytes) {
      batches.push(current);
      current = [];
      currentBytes = 2;
    }
    current.push(op);
    currentBytes += opBytes;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/**
 * Deliver the shift's undelivered ops to the cloud, exactly once each.
 *
 * Posts to the hub's own replay endpoint (Task 1, server/src/controllers/
 * hubReplay.controller.js), agent-token authenticated — the same shared
 * dispatch path (`replayOpsFor`) the staff replay route uses, so the cloud
 * assigns the real order/token numbers from its live sequence and
 * OfflineOpAudit's unique (restaurantId, clientOpId) index makes a resend a
 * no-op. That is why a device holding an op the cloud already has costs
 * nothing to resend.
 *
 * A `duplicate` counts as drained — the cloud already has it. A TERMINAL
 * `failed` also counts as drained: an op that can never apply would otherwise
 * be resent on every reconnect for ever, which is the exact bug that left six
 * real punches stranded for a month (2026-08-23, offline.controller.js's own
 * header). An `error` — the cloud REFUSING an op it cannot even attribute — is
 * terminal for the same reason, and is additionally dead-lettered to a sibling
 * file and counted, because unlike a `failed` the cloud stored no audit row of
 * its own for it. Only a transient failure stays pending, retried on the next
 * drain.
 *
 * Never throws. An unreachable cloud, a malformed response, a 5xx — all leave
 * the remaining log pending and return normally, because a stalled sync must
 * not take the hub down and the op-log is the shift's takings, never destroyed
 * to make a sync look clean.
 *
 * @param {object} opts
 * @param {import('./opLog.js').OpLog} opts.opLog
 * @param {string} opts.serverUrl
 * @param {string} opts.agentToken
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {(result: object) => void} [opts.emit] called once per applied/duplicate
 *   result with `{ clientOpId, serverId, orderNumber, status }` — the temp→real
 *   id mapping a connected screen needs to stop showing a local ref.
 * @param {number} [opts.batchSize]
 * @param {number} [opts.maxBatchBytes]
 * @returns {Promise<{ drained: number, failed: number, deadLettered: number, skipped: boolean }>}
 *   `deadLettered` is a SUBSET of `failed`: ops the cloud refused outright, now
 *   parked in `oplog.deadletter.jsonl` and never re-sent. Surfaced by the caller
 *   (lifecycle.js) so a refusal is visible rather than silent.
 */
export async function drainOpLog({
  opLog, serverUrl, agentToken, fetchImpl = fetch, emit,
  batchSize = DEFAULT_BATCH_SIZE, maxBatchBytes = DEFAULT_MAX_BATCH_BYTES,
}) {
  const pending = opLog.pendingDrain();
  if (pending.length === 0) return { drained: 0, failed: 0, deadLettered: 0, skipped: false };

  const base = String(serverUrl || '').replace(/\/$/, '');
  const batches = makeBatches(pending, batchSize, maxBatchBytes);

  let drained = 0;
  let failed = 0;
  let deadLettered = 0;

  for (const batch of batches) {
    let res;
    try {
      res = await fetchImpl(`${base}/api/v1/print-agent/hub-replay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${agentToken}` },
        body: JSON.stringify({ ops: batch }),
      });
    } catch {
      // Unreachable cloud. Everything in this batch, and every batch after it
      // (we stop rather than trying the next one against a cloud that just
      // failed), stays pending for the next drain cycle.
      return { drained, failed, deadLettered, skipped: true };
    }

    let body = null;
    if (res?.ok) {
      try { body = await res.json(); } catch { body = null; }
    }
    if (!res?.ok || !body || !Array.isArray(body.results)) {
      // The cloud answered but not usefully (a 5xx, a malformed body). Treat
      // exactly like unreachable rather than guessing at partial progress.
      return { drained, failed, deadLettered, skipped: true };
    }

    const toMarkDrained = [];
    const refused = [];
    for (const result of body.results) {
      const { clientOpId, status, terminal } = result;
      if (!clientOpId) continue;
      if (status === 'applied' || status === 'duplicate') {
        toMarkDrained.push(clientOpId);
        drained += 1;
        emit?.(result);
      } else if (status === 'failed' && terminal === true) {
        toMarkDrained.push(clientOpId);
        failed += 1;
        emit?.(result);
      } else if (status === 'error') {
        // The cloud REFUSED this op — hubReplay.controller.js answers `error` for
        // one it cannot even attribute (no staffId/staffRole, realistically a log
        // that survived an agent upgrade from a build before stamping). A
        // validation refusal cannot be fixed by retrying: before this it fell into
        // the "leave it pending" branch below and rode every future batch for the
        // life of the file — the same bug this file's header says it exists to
        // prevent. Terminal, then: dead-lettered to a sibling file (never deleted —
        // it is still a real punch) and counted, so it is visible rather than
        // silent.
        refused.push({ clientOpId, error: result.error });
        failed += 1;
      } else {
        // Transient failure ('failed' with terminal !== true) or an
        // unrecognised status — leave it pending, retried on the next drain.
        failed += 1;
      }
    }
    opLog.markDrained(toMarkDrained);
    if (refused.length) deadLettered += opLog.deadLetter(refused);
  }

  return { drained, failed, deadLettered, skipped: false };
}
