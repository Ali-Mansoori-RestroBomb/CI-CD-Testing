import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

/**
 * Dropdown for reprinting KOTs.
 * Props:
 *   - order: { _id, restaurantId, kotPrints? } — order doc with optional kotPrints[]
 *   - onSuccess?: (msg) => void  — called when reprint succeeds (parent shows feedback)
 *   - onError?: (msg) => void    — called when reprint fails
 *
 * Renders a "Print KOT ▾" button that opens a small dropdown with:
 *   - Reprint latest
 *   - Reprint #N (one row per existing kotPrints[] entry)
 *
 * Hitting "Reprint latest" with no prior KOTs still works (the server will
 * fall through to a fresh print).
 */
export default function KotReprintMenu({ order, onSuccess, onError }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const prints = Array.isArray(order?.kotPrints) ? order.kotPrints : [];

  async function reprint(sequence) {
    setBusy(true);
    try {
      const body = { orderId: order._id, type: 'kot' };
      if (typeof sequence === 'number') body.kotSequence = sequence;
      await axios.post(`/restaurants/${order.restaurantId}/orders/print`, body);
      onSuccess?.('KOT reprint queued');
    } catch (err) {
      onError?.(err.response?.data?.error || 'KOT reprint failed');
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={busy}
        onClick={() => setOpen(!open)}
        className="px-3 py-1.5 text-sm bg-white hover:bg-gray-50 rounded border border-gray-300 disabled:opacity-50"
      >
        {busy ? 'Printing…' : 'Print KOT ▾'}
      </button>
      {open && (
        <div className="absolute right-0 mt-1 z-10 w-48 bg-white border border-gray-200 rounded shadow-lg">
          <button
            type="button"
            onClick={() => reprint()}
            className="w-full text-left px-3 py-2 text-sm hover:bg-gray-100"
          >
            Reprint latest
          </button>
          {prints.length > 0 && <div className="border-t border-gray-100" />}
          {prints.map((p) => (
            <button
              key={p.sequence + (p.printedAt || '')}
              type="button"
              onClick={() => reprint(p.sequence)}
              className="w-full text-left px-3 py-2 text-sm hover:bg-gray-100"
            >
              KOT #{p.sequence}{p.isReprint ? ' (reprint)' : p.sequence === 1 ? ' (initial)' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
