import axios from '../api/axiosInstance.js';
import { allOps, removeOp, refreshUnsynced } from './offlineOutbox.js';
import { ensureLease } from './offlineLease.js';
import { useConnectionStore } from '../store/connectionStore.js';
import { useAuthStore } from '../store/authStore.js';

let syncing = false;

/** Drain the outbox to /offline/replay. applied|duplicate → remove; failed → keep for retry. */
export async function syncNow() {
  if (syncing || !useConnectionStore.getState().online) return;
  const rid = useAuthStore.getState().user?.restaurantId;
  if (!rid) return;
  const ops = await allOps();
  if (!ops.length) return;
  syncing = true;
  try {
    // Sort by clientTs so a create always replays before its settle/cancel.
    const sorted = [...ops].sort((a, b) => new Date(a.clientTs) - new Date(b.clientTs));
    const { data } = await axios.post(
      `/restaurants/${rid}/offline/replay`,
      { ops: sorted.map((o) => ({
        clientOpId: o.clientOpId, opType: o.opType, orderNumber: o.orderNumber,
        tokenNumber: o.tokenNumber, targetOrderId: o.targetOrderId, tableId: o.tableId,
        targetTableId: o.targetTableId, invoiceNumber: o.invoiceNumber, deviceId: o.deviceId,
        leaseId: o.leaseId, clientTs: o.clientTs, payload: o.payload,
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
      // failed/error → leave queued; a later sync retries.
    }
    await refreshUnsynced();
    try { window.dispatchEvent(new CustomEvent('rb-offline-synced', { detail: { idMap, results } })); } catch { /* ignore */ }
  } catch {
    // still offline / transient — next online tick retries.
  } finally {
    syncing = false;
  }
}

// Auto-drive: on every (re)connect, top up the lease then drain. On load, do the same.
let prevOnline = useConnectionStore.getState().online;
useConnectionStore.subscribe((state) => {
  if (state.online && !prevOnline) ensureLease().then(syncNow);
  prevOnline = state.online;
});

if (typeof window !== 'undefined') {
  refreshUnsynced();
  if (useConnectionStore.getState().online) ensureLease().then(syncNow);
}
