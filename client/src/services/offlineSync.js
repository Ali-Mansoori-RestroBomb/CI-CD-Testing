import axios from '../api/axiosInstance.js';
import { pendingOps, removeOp, refreshUnsynced, markOpFailed } from './offlineOutbox.js';
import { ensureDeviceLabel } from './offlineDeviceLabel.js';
import { useConnectionStore } from '../store/connectionStore.js';
import { useAuthStore } from '../store/authStore.js';
import { isHubOrigin } from './hubOrigin.js';
import { sendOpToHub, HubRefused } from './hubOps.js';

let syncing = false;

/** The frozen op envelope, as both drains send it. Nothing else off the stored op travels. */
const envelope = (o) => ({
  clientOpId: o.clientOpId, opType: o.opType, ref: o.ref,
  targetOrderId: o.targetOrderId, tableId: o.tableId,
  targetTableId: o.targetTableId, deviceId: o.deviceId,
  clientTs: o.clientTs, payload: o.payload,
});

/**
 * Drain the outbox to the HUB (Critical #1).
 *
 * On a hub origin the outbox is the fallback `persistOp` used when the hub post
 * failed — an AP association drop, a wedged counter PC, a 5xx. Before this, that op
 * had nowhere to go: `syncNow` posted the CLOUD's `/restaurants/:rid/offline/replay`,
 * which on this origin resolves to the hub, which does not implement it and answers
 * its catch-all 503 for ever. The op was not dead-lettered (so no banner), not
 * visible from the cloud origin (storage is origin-scoped) and not in the hub's
 * `oplog.jsonl` (so the recovery upload could not find it either). Silent revenue
 * loss — the exact failure this whole feature exists to prevent.
 *
 * One op per request, because `/hub/ops` takes one op, and IN ORDER, because the
 * op-log's sequence is what the cloud later replays: a settle must never reach the
 * log ahead of the create it settles.
 *
 * The drain STOPS at the first op the hub did not take, for that same ordering
 * reason — skipping ahead would put a settle in the log before its create. Which
 * means a permanently-undeliverable op would block everything queued behind it, so
 * an op the HUB ITSELF declined (a 400/500/503 — reachable, and still no) counts an
 * attempt and dead-letters at the cap, freeing the queue and surfacing the op in the
 * stuck banner rather than stranding the shift silently. An op that merely could not
 * be reached costs nothing: the hub blinked, and the next tick tries again.
 *
 * A refusal (401 stale hub session, 403 this role may not write here) counts no
 * attempt at all and drops no op — the staff member signs back in, or hands the till
 * to someone who may punch, and the same ops go through untouched.
 */
async function drainToHub(sorted) {
  const results = [];
  for (const op of sorted) {
    let outcome;
    try {
      outcome = await sendOpToHub(envelope(op));
    } catch (err) {
      // A HubRefused is the hub's final word on THIS session, not on this op.
      if (!(err instanceof HubRefused)) await markOpFailed(op.clientOpId, { error: String(err?.message || err) });
      break;
    }
    if (!outcome.ok) {
      if (outcome.reachable) {
        await markOpFailed(op.clientOpId, { error: `the hub did not accept this op (${outcome.status})` });
      }
      break;
    }
    results.push({ clientOpId: op.clientOpId, status: 'applied', ref: outcome.body?.ref ?? null });
    await removeOp(op.clientOpId);
  }
  return results;
}

/** Drain the outbox to /offline/replay. applied|duplicate → remove; failed → count, then dead-letter. */
export async function syncNow() {
  if (syncing || !useConnectionStore.getState().online) return;
  const onHub = isHubOrigin();
  const rid = useAuthStore.getState().user?.restaurantId;
  // The hub serves exactly one shop and reads the restaurant off its own snapshot, so
  // its drain needs no restaurantId — and a hub session is not guaranteed to carry one.
  if (!rid && !onHub) return;
  const ops = await pendingOps();
  if (!ops.length) return;
  syncing = true;
  try {
    // Sort by clientTs so a create always replays before its settle/cancel.
    const sorted = [...ops].sort((a, b) => new Date(a.clientTs) - new Date(b.clientTs));
    if (onHub) {
      const results = await drainToHub(sorted);
      await refreshUnsynced();
      // No idMap: the hub assigns no server id or order number (the cloud does that
      // when the hub itself drains), so there is no tmp→real mapping to announce. The
      // hub fans the op out over its own socket, which is how every screen — this one
      // included — learns the order is now on the shift's log.
      try { window.dispatchEvent(new CustomEvent('rb-offline-synced', { detail: { idMap: {}, results } })); } catch { /* ignore */ }
      return;
    }
    const { data } = await axios.post(
      `/restaurants/${rid}/offline/replay`,
      // No orderNumber/tokenNumber/invoiceNumber: the device does not mint those any more,
      // the server assigns them here from the live sequence. `ref` is the device's own
      // label for the order ("A-3"), which is what printed on its offline KOT.
      { ops: sorted.map(envelope) },
      { _skipOfflineQueue: true },
    );
    const results = data?.results || [];
    const idMap = {};
    for (const r of results) {
      if (r.status === 'applied' || r.status === 'duplicate') {
        idMap[`tmp-${r.clientOpId}`] = { serverId: r.serverId, orderNumber: r.orderNumber };
        await removeOp(r.clientOpId);
      }
      else if (r.status === 'failed') {
        // Record the attempt. A failure the server flagged terminal, or one that
        // has now failed MAX_ATTEMPTS times, is dead-lettered: still on the
        // device, but no longer re-sent and no longer trusted by the UI. Before
        // this, an op that could never apply retried for ever and kept its spot
        // showing as free whatever the server said.
        await markOpFailed(r.clientOpId, { error: r.error, terminal: r.terminal === true });
      }
    }
    await refreshUnsynced();
    try { window.dispatchEvent(new CustomEvent('rb-offline-synced', { detail: { idMap, results } })); } catch { /* ignore */ }
  } catch {
    // still offline / transient — next online tick retries.
  } finally {
    syncing = false;
  }
}

// Auto-drive: on every (re)connect, make sure this device has its label, then drain the
// outbox. On load, do the same. Unlike the lease this replaced, the label request is
// skipped once cached and reserves no numbers, so an outlet that never goes offline pays
// nothing for arming.
let prevOnline = useConnectionStore.getState().online;
useConnectionStore.subscribe((state) => {
  if (state.online && !prevOnline) ensureDeviceLabel().then(syncNow);
  prevOnline = state.online;
});

/**
 * How often a device on a HUB origin retries its own outbox.
 *
 * Every other drain is driven by an offline→online transition. On a hub origin that
 * transition never comes: the hub's `/api/v1/health` answers throughout the outage,
 * so `online` is true from the moment the device lands there until it leaves. An op
 * that fell back to the outbox — the two-second AP association drop that is Critical
 * #1's whole scenario, or the 5s timeout on a wedged hub — would therefore sit in
 * IndexedDB until someone reloaded the page or pressed "Sync now" in Settings. Having
 * somewhere to drain to is not the same as ever going there.
 *
 * 15s: fast enough that a captain does not finish a table before the kitchen hears
 * about the order, cheap enough to be nothing — `syncNow` returns immediately when
 * the outbox is empty, which it is on all but the unluckiest punches.
 */
export const HUB_DRAIN_INTERVAL_MS = 15_000;

/** Arm the hub-origin drain cadence. Returns the timer so a test can clear it. */
export function startHubDrainCadence(intervalMs = HUB_DRAIN_INTERVAL_MS) {
  return setInterval(() => { syncNow(); }, intervalMs);
}

if (typeof window !== 'undefined') {
  refreshUnsynced();
  if (useConnectionStore.getState().online) ensureDeviceLabel().then(syncNow);
  if (isHubOrigin()) startHubDrainCadence();
}
