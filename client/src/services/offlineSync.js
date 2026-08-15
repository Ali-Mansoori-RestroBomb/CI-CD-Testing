import axios from '../api/axiosInstance.js';
import { pendingOps, removeOp, refreshUnsynced, markOpFailed } from './offlineOutbox.js';
import { ensureDeviceLabel } from './offlineDeviceLabel.js';
import { useConnectionStore } from '../store/connectionStore.js';
import { useAuthStore } from '../store/authStore.js';

let syncing = false;

/** Drain the outbox to /offline/replay. applied|duplicate → remove; failed → count, then dead-letter. */
export async function syncNow() {
  if (syncing || !useConnectionStore.getState().online) return;
  const rid = useAuthStore.getState().user?.restaurantId;
  if (!rid) return;
  const ops = await pendingOps();
  if (!ops.length) return;
  syncing = true;
  try {
    // Sort by clientTs so a create always replays before its settle/cancel.
    const sorted = [...ops].sort((a, b) => new Date(a.clientTs) - new Date(b.clientTs));
    const { data } = await axios.post(
      `/restaurants/${rid}/offline/replay`,
      // No orderNumber/tokenNumber/invoiceNumber: the device does not mint those any more,
      // the server assigns them here from the live sequence. `ref` is the device's own
      // label for the order ("A-3"), which is what printed on its offline KOT.
      { ops: sorted.map((o) => ({
        clientOpId: o.clientOpId, opType: o.opType, ref: o.ref,
        targetOrderId: o.targetOrderId, tableId: o.tableId,
        targetTableId: o.targetTableId, deviceId: o.deviceId,
        clientTs: o.clientTs, payload: o.payload,
      })) },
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

if (typeof window !== 'undefined') {
  refreshUnsynced();
  if (useConnectionStore.getState().online) ensureDeviceLabel().then(syncNow);
}
