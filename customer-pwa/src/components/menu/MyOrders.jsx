import { useCallback, useEffect, useState } from 'react';
import { getOrders, updateOrderStatus } from '../../selfOrderWallet.js';
import { getOrderStatus } from '../../api.js';

const TERMINAL = new Set(['served', 'delivered', 'cancelled', 'rejected']);
const REFRESH_MS = 15000;

const STATUS_LABEL = {
  received: 'Received',
  preparing: 'Preparing',
  ready: 'Ready — pick up',
  served: 'Served',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  rejected: 'Cancelled',
  pending_approval: 'Sent',
  payment_pending: 'Payment pending',
};

function BagIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
      <path d="M3 6h18" />
      <path d="M16 10a4 4 0 0 1-8 0" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" /><path d="m6 6 12 12" />
    </svg>
  );
}

export default function MyOrders({ restaurantId, onClose }) {
  const [orders, setOrders] = useState(() => getOrders(restaurantId));

  const refresh = useCallback(async () => {
    const current = getOrders(restaurantId);
    await Promise.all(
      current
        .filter((o) => !TERMINAL.has(o.orderStatus))
        .map(async (o) => {
          try {
            const res = await getOrderStatus(o.orderNumber, restaurantId);
            if (!res) return;
            const patch = {};
            if (res.status) patch.orderStatus = res.status;
            if (res.payment?.status === 'paid') patch.paymentStatus = 'paid';
            if (Object.keys(patch).length) updateOrderStatus(restaurantId, o.orderId, patch);
          } catch {
            /* keep last known status; retry next tick */
          }
        }),
    );
    setOrders(getOrders(restaurantId));
  }, [restaurantId]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(id);
  }, [refresh]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-stone-50">
      <header className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2 text-stone-800">
          <BagIcon />
          <h2 className="text-lg font-semibold">My orders</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 text-stone-500 hover:bg-stone-100">
          <CloseIcon />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {orders.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-stone-500">
            <BagIcon />
            <p className="mt-3 text-base">No orders yet</p>
            <p className="mt-1 text-sm text-stone-400">Your token will appear here after you order.</p>
          </div>
        ) : (
          <ul className="mx-auto flex max-w-md flex-col gap-4">
            {orders.map((o) => {
              const paid = o.paymentStatus === 'paid';
              return (
                <li key={o.orderId} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-stone-400">Token</p>
                      <p className="text-4xl font-bold leading-none text-stone-900">{o.tokenNumber ?? o.orderNumber}</p>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-sm font-semibold ${paid ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}
                    >
                      {paid ? 'PAID' : `UNPAID · ₹${o.total ?? 0}`}
                    </span>
                  </div>

                  <p className="mt-3 inline-block rounded-full bg-stone-100 px-3 py-1 text-sm font-medium text-stone-700">
                    {STATUS_LABEL[o.orderStatus] || 'Received'}
                  </p>

                  <ul className="mt-3 space-y-1 text-sm text-stone-600">
                    {(o.items || []).map((it, i) => (
                      <li key={i} className="flex justify-between">
                        <span>{it.name}</span>
                        <span className="text-stone-400">× {it.qty}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
