import { useState } from 'react';
import { dispatchPrint } from '../../services/printDispatcher.js';

/**
 * Reprint KOT for an order. Delegates to printDispatcher which handles
 * agent-queue / Web Bluetooth / system dialog fallbacks based on
 * settings.printerType + live agent connectivity.
 *
 * Props:
 *   - order: { _id, restaurantId, orderNumber?, kotPrints? }
 *   - restaurant: lean restaurant (needs settings.printerType + _id)
 *   - onSuccess?: (msg) => void
 *   - onError?: (msg) => void
 */
export default function KotReprintMenu({ order, restaurant, onSuccess, onError }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const prints = Array.isArray(order?.kotPrints) ? order.kotPrints : [];
  const printerType = restaurant?.settings?.printerType;

  // Hide entirely if no printer is configured.
  if (!printerType || printerType === 'none') return null;

  async function reprint(sequence) {
    setBusy(true);
    try {
      // Special-case: agent mode + explicit sequence → call the server-side reprint
      // endpoint directly with kotSequence (printDispatcher doesn't pass that param through).
      // Browser fallbacks (Web Bluetooth raw-bytes / system print) only honor the LATEST KOT.
      if (typeof sequence === 'number' && printerType === 'agent') {
        const axios = (await import('../../api/axiosInstance.js')).default;
        await axios.post(`/restaurants/${restaurant._id}/orders/print`, {
          orderId: order._id,
          type: 'kot',
          kotSequence: sequence,
        });
        onSuccess?.('KOT reprint sent to printer');
      } else {
        const result = await dispatchPrint({
          restaurant,
          order,
          type: 'kot',
          source: 'kot-reprint',
        });
        onSuccess?.(result.message);
      }
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'KOT reprint failed';
      onError?.(msg);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  const browserFallback = printerType === 'bluetooth' || printerType === 'browser_print';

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
              disabled={browserFallback && p.sequence !== prints.at(-1)?.sequence}
              title={
                browserFallback && p.sequence !== prints.at(-1)?.sequence
                  ? 'Browser fallback only supports reprint-latest; install the agent app for older slips'
                  : undefined
              }
            >
              KOT #{p.sequence}{p.isReprint ? ' (reprint)' : p.sequence === 1 ? ' (initial)' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
