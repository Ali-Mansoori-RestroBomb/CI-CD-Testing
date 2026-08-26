import { useState } from 'react';
import { useConnectionStore } from '../../store/connectionStore.js';
import { useAuthStore } from '../../store/authStore.js';
import { allOps, isDeadLettered, removeOp } from '../../services/offlineOutbox.js';

const OP_LABELS = {
  create_order: 'New order',
  settle: 'Settle order',
  cancel: 'Cancel order',
  bill_done: 'Close bill',
  transfer_session: 'Transfer table',
};

/**
 * Connection state, and anything the device could not send.
 *
 * The stuck row matters as much as the offline one: an op we have stopped
 * retrying used to leave no trace at all once the device was back online, so a
 * spot it had frozen looked like an unexplainable fault. Whoever is standing at
 * the counter should be able to see that this device is holding something.
 *
 * Dismissing one is owner/manager-only and asks for confirmation — a stuck op
 * is exactly the shape of a real, un-applied punch as often as it is a stale
 * duplicate of something that already succeeded elsewhere, and clearing it is
 * the one action here that can throw away a genuine order or settle.
 */
export default function OfflineBanner() {
  const online = useConnectionStore((s) => s.online);
  const unsynced = useConnectionStore((s) => s.unsyncedCount);
  const stuck = useConnectionStore((s) => s.stuckCount);
  const role = useAuthStore((s) => s.user?.role);
  const canDismiss = role === 'owner' || role === 'manager';
  const [open, setOpen] = useState(false);
  const [stuckOps, setStuckOps] = useState(null);

  if (online && !stuck) return null;

  if (!online) {
    return (
      <div className="sticky top-0 z-[60] flex items-center justify-center gap-2 bg-amber-500 px-4 py-1.5 text-center text-xs font-semibold text-white sm:text-sm">
        <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-white" />
        Offline — saving on this device{unsynced ? ` · ${unsynced} unsynced` : ''}. It&rsquo;ll sync when you&rsquo;re back online.
      </div>
    );
  }

  const toggleOpen = async () => {
    if (!open) setStuckOps((await allOps()).filter(isDeadLettered));
    setOpen((v) => !v);
  };

  const dismiss = async (op) => {
    const what = OP_LABELS[op.opType] || op.opType;
    const where = op.ref || op.tableId || op.targetOrderId || '';
    const ok = window.confirm(
      `Dismiss this stuck action?\n\n${what}${where ? ` — ${where}` : ''}\n${op.lastError || ''}\n\n` +
      'Only dismiss once you have confirmed the order/bill was actually completed another way. ' +
      'This cannot be undone from this device.',
    );
    if (!ok) return;
    await removeOp(op.clientOpId);
    setStuckOps((prev) => (prev || []).filter((o) => o.clientOpId !== op.clientOpId));
  };

  return (
    <div className="sticky top-0 z-[60]">
      <button
        type="button"
        onClick={toggleOpen}
        className="flex w-full items-center justify-center gap-2 bg-danger-600 px-4 py-1.5 text-center text-xs font-semibold text-white sm:text-sm"
      >
        <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 9v4M12 17h.01" />
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        </svg>
        {stuck === 1 ? '1 action on this device could not be saved' : `${stuck} actions on this device could not be saved`}
        {canDismiss ? ' — tap for details' : ' — show this to support.'}
      </button>
      {open && canDismiss && (
        <div className="max-h-64 overflow-y-auto border-b border-danger-700 bg-danger-50 px-3 py-2 text-xs text-danger-900 sm:text-sm">
          {(stuckOps || []).length === 0 ? (
            <p className="py-1 text-center text-danger-700">Nothing stuck right now.</p>
          ) : (
            <ul className="space-y-2">
              {stuckOps.map((op) => (
                <li key={op.clientOpId} className="flex items-start justify-between gap-2 rounded-lg bg-white/60 px-2.5 py-2">
                  <div className="min-w-0">
                    <div className="font-semibold">
                      {OP_LABELS[op.opType] || op.opType}
                      {(op.ref || op.tableId || op.targetOrderId) && (
                        <span className="font-normal text-danger-700"> · {op.ref || op.tableId || op.targetOrderId}</span>
                      )}
                    </div>
                    {op.lastError && <div className="truncate text-danger-700">{op.lastError}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() => dismiss(op)}
                    className="shrink-0 rounded-full bg-danger-600 px-3 py-1 font-bold text-white"
                  >
                    Dismiss
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
