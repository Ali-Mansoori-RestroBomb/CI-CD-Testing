import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

/**
 * Move a takeaway order onto a free table (#9, KYC).
 *
 * A guest who ordered to take away decides to sit down. Rather than voiding and
 * re-punching — losing the token, the kitchen ticket and the elapsed time — the
 * order is attached to a table and carries on as a normal dine-in bill.
 *
 * Only genuinely free tables are offered. Occupied ones are listed but disabled
 * with who is on them, rather than hidden: staff looking for "table 6" need to see
 * that it exists and is taken, not wonder why it vanished.
 */
export default function MoveToTableModal({ restaurantId, order, onClose, onMoved }) {
  const [tables, setTables] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await axios.get(`/restaurants/${restaurantId}/tables`);
        if (!cancelled) setTables(Array.isArray(data) ? data : (data?.tables ?? []));
      } catch (_) {
        if (!cancelled) { setTables([]); setError('Could not load tables'); }
      }
    })();
    return () => { cancelled = true; };
  }, [restaurantId]);

  const move = async (tableId) => {
    setBusy(true);
    setError('');
    try {
      const { data } = await axios.post(
        `/restaurants/${restaurantId}/orders/${order._id}/move-to-table`,
        { tableId }
      );
      onMoved?.(data);
      onClose();
    } catch (err) {
      // The server re-checks occupancy at the moment of the move, so a table that
      // looked free a second ago can still be refused. Surface that, do not retry.
      setError(err.response?.data?.error || 'Could not move the order');
      setBusy(false);
    }
  };

  const isFree = (t) => t.isActive !== false && !t.hasOpenSession && !t.occupied && !t.currentSessionId;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Move to table">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <h2 className="text-base font-bold text-gray-900">Move to a table</h2>
        <p className="mt-1 text-sm text-gray-500">
          {order?.orderNumber} will continue as a dine-in bill on the table you pick.
          Prices stay exactly as ordered.
        </p>

        {tables === null && <p className="mt-4 text-sm text-gray-400">Loading tables…</p>}

        {tables && tables.length === 0 && (
          <p className="mt-4 text-sm text-gray-500">No tables are set up yet.</p>
        )}

        {tables && tables.length > 0 && (
          <div className="mt-4 grid max-h-72 grid-cols-3 gap-2 overflow-y-auto">
            {tables.map((t) => {
              const free = isFree(t);
              return (
                <button
                  key={t._id}
                  type="button"
                  disabled={!free || busy}
                  onClick={() => move(t._id)}
                  aria-label={`${t.name || `Table ${t.tableNumber}`}${free ? '' : ' — occupied'}`}
                  className={`rounded-xl border px-2 py-3 text-sm font-semibold transition ${
                    free
                      ? 'border-gray-200 bg-white text-gray-800 hover:border-gray-900 hover:bg-gray-50'
                      : 'cursor-not-allowed border-gray-100 bg-gray-50 text-gray-300'
                  }`}
                >
                  <span className="block">{t.name || `Table ${t.tableNumber}`}</span>
                  {!free && <span className="block text-[10px] font-medium">occupied</span>}
                </button>
              );
            })}
          </div>
        )}

        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-40"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
