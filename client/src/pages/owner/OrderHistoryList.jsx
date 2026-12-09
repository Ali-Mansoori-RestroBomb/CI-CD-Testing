import { useState, useEffect } from 'react';
import { fetchOrderAudit } from '../../api/orders.js';

const ACTION_LABELS = {
  reconcile: 'Order edited',
  settle: 'Settled',
  void_item: 'Item voided',
  cancel: 'Order cancelled',
  assign_rider: 'Rider assigned',
  status_change: 'Status changed',
};

/** Small per-action inline SVG icon — never emoji. */
function ActionIcon({ action }) {
  const common = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  switch (action) {
    case 'reconcile':
      return <svg {...common}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>;
    case 'settle':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M9 12l2 2 4-4" /></svg>;
    case 'void_item':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M9 9l6 6M15 9l-6 6" /></svg>;
    case 'cancel':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M9 9l6 6M15 9l-6 6" /></svg>;
    case 'assign_rider':
      return <svg {...common}><circle cx="6" cy="18" r="2.5" /><circle cx="17" cy="18" r="2.5" /><path d="M6 18l3-8h5l3 8M9 10l2-5h3" /></svg>;
    case 'status_change':
      return <svg {...common}><path d="M3 12a9 9 0 1 0 3-6.7M3 12V5m0 7h7" /></svg>;
    default:
      return <svg {...common}><circle cx="12" cy="12" r="9" /></svg>;
  }
}

function formatValue(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/**
 * OrderHistoryList — read-only audit timeline for an order, newest first.
 * Fetches on mount via GET .../orders/:id/audit.
 */
export default function OrderHistoryList({ restaurantId, orderId }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchOrderAudit(restaurantId, orderId)
      .then((data) => { if (!cancelled) setRows(Array.isArray(data) ? data : []); })
      .catch((err) => { if (!cancelled) setError(err?.response?.data?.error || 'Failed to load history.'); });
    return () => { cancelled = true; };
  }, [restaurantId, orderId]);

  if (error) {
    return <p className="text-[13px] font-medium text-red-600">{error}</p>;
  }

  if (rows === null) {
    return <p className="text-[13px] text-gray-400">Loading history…</p>;
  }

  if (rows.length === 0) {
    return <p className="text-[13px] text-gray-400">No changes recorded for this order yet.</p>;
  }

  return (
    <div className="space-y-3">
      {rows.map((row, i) => (
        <div key={row._id || i} className="rounded-2xl bg-black/[0.02] px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black/[0.05] text-gray-500">
              <ActionIcon action={row.action} />
            </span>
            <p className="text-[13px] font-semibold text-gray-800">
              {ACTION_LABELS[row.action] || row.action}
            </p>
            <span className="ml-auto text-[12px] text-gray-400">
              {row.createdAt
                ? new Date(row.createdAt).toLocaleString('en-IN', {
                    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                  })
                : ''}
            </span>
          </div>
          <p className="mt-1 text-[12px] text-gray-500">
            {row.performedBy?.name || 'Staff'}
            {row.performedBy?.role ? ` (${row.performedBy.role})` : ''}
          </p>

          {row.note && (
            <p className="mt-1.5 text-[12px] italic text-gray-600">"{row.note}"</p>
          )}

          {Array.isArray(row.changes) && row.changes.length > 0 && (
            <div className="mt-2 space-y-0.5">
              {row.changes.map((c, j) => (
                <p key={j} className="text-[12px] text-gray-500">
                  <span className="font-medium text-gray-600">{c.field}</span>
                  {': '}
                  {formatValue(c.from)} <span aria-hidden="true">→</span> {formatValue(c.to)}
                </p>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
