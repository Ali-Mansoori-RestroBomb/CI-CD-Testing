import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function AggregatorRingModal({ order, secondsRemaining, onResolved, onReject }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (!order) return null;

  const vendorColor = order.vendor === 'swiggy' ? 'bg-orange-500' : 'bg-red-500';

  const send = async (status) => {
    setBusy(true);
    setErr('');
    try {
      await axios.post(
        `/restaurants/${order.restaurantId}/orders/${order.orderId}/status`,
        { status }
      );
      if (status === 'cancelled') {
        onReject?.();
      }
      onResolved?.();
    } catch (e) {
      setErr(e.response?.data?.error || 'Failed to update order');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60">
      <div className="bg-white rounded-xl shadow-2xl p-6 max-w-md w-full">
        <div className="flex items-center gap-2 mb-4">
          <span className={`px-2 py-1 rounded text-white text-xs font-bold uppercase ${vendorColor}`}>
            {order.vendor}
          </span>
          <span className="text-gray-500 text-sm">{secondsRemaining}s</span>
        </div>
        <h2 className="text-lg font-semibold">{order.customerName || 'Customer'}</h2>
        <p className="text-gray-700 text-sm mt-1">₹{order.total}</p>
        <ul className="mt-3 space-y-1 text-sm text-gray-700">
          {(order.items || []).map((it, i) => (
            <li key={i}>{it.quantity}× {it.name}</li>
          ))}
        </ul>
        {err ? <p className="mt-3 text-sm text-red-600">{err}</p> : null}
        <div className="flex gap-2 mt-5">
          <button
            onClick={() => send('cancelled')}
            disabled={busy}
            className="flex-1 py-3 border border-red-300 text-red-700 rounded-lg font-medium disabled:opacity-60"
          >
            Reject
          </button>
          <button
            onClick={() => send('received')}
            disabled={busy}
            className="flex-1 py-3 bg-green-600 text-white rounded-lg font-medium disabled:opacity-60"
          >
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}
