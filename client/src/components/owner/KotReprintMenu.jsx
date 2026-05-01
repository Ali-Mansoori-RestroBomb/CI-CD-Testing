import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { printEscPosViaBluetooth, isBluetoothSupported } from '../../services/bluetoothPrinter.js';

/**
 * Reprint KOT for an order. Dispatches to LAN (server-side) or Bluetooth
 * (client-side via Web Bluetooth) based on `printerType`.
 *
 * Props:
 *   - order: { _id, restaurantId, orderNumber?, kotPrints? }
 *   - printerType?: 'lan' | 'browser' | 'relay' | 'none'  — defaults to 'lan' if undefined
 *   - onSuccess?: (msg) => void
 *   - onError?: (msg) => void
 */
export default function KotReprintMenu({ order, printerType = 'lan', onSuccess, onError }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const prints = Array.isArray(order?.kotPrints) ? order.kotPrints : [];

  // Hide entirely if no printer is configured.
  if (printerType === 'none' || !printerType) return null;

  async function reprintLan(sequence) {
    const body = { orderId: order._id, type: 'kot' };
    if (typeof sequence === 'number') body.kotSequence = sequence;
    await axios.post(`/restaurants/${order.restaurantId}/orders/print`, body);
  }

  async function reprintBluetooth() {
    if (!isBluetoothSupported()) {
      throw new Error('Web Bluetooth not supported in this browser. Use Chrome or Edge.');
    }
    const res = await axios.get(
      `/restaurants/${order.restaurantId}/orders/${order._id}/receipt-escpos?type=kot`,
      { responseType: 'arraybuffer' }
    );
    await printEscPosViaBluetooth(res.data);
  }

  async function reprint(sequence) {
    setBusy(true);
    try {
      if (printerType === 'browser') {
        // Bluetooth path doesn't honour kotSequence (BT GET returns latest only) —
        // explicit sequence options are still shown for clarity, but they all replay latest.
        await reprintBluetooth();
      } else {
        // LAN + relay both go through the server-side POST.
        await reprintLan(sequence);
      }
      onSuccess?.('KOT reprint sent');
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'KOT reprint failed';
      onError?.(msg);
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
              disabled={printerType === 'browser' && p.sequence !== prints.at(-1)?.sequence}
              title={printerType === 'browser' && p.sequence !== prints.at(-1)?.sequence
                ? 'Bluetooth only supports reprint-latest; use a LAN printer for older slips'
                : undefined}
            >
              KOT #{p.sequence}{p.isReprint ? ' (reprint)' : p.sequence === 1 ? ' (initial)' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
