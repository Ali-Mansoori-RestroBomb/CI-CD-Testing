import { useState, useEffect, useCallback } from 'react';
import { api } from '@/api.js';

const STATUS_CONFIG = {
  received: { label: 'Order received', color: 'text-gray-500', bg: 'bg-gray-100' },
  preparing: { label: 'Preparing...', color: 'text-yellow-600', bg: 'bg-yellow-50', animate: true },
  ready: { label: 'Ready! Pick up at counter', color: 'text-green-600', bg: 'bg-green-50' },
  served: { label: 'Picked up. Thank you!', color: 'text-gray-400', bg: 'bg-gray-50' },
};

export default function TokenScreen({ order, status, onReset, kioskMode = false }) {
  const [queuePosition, setQueuePosition] = useState(null);

  const tokenDisplay = order?.tokenNumber || order?.orderNumber;
  const isTakeaway = order?.isTakeaway;

  const fetchQueue = useCallback(async () => {
    if (!order?._id) return;
    try {
      const res = await api.get(`/public/orders/${order._id}/queue-position`);
      setQueuePosition(res.data);
    } catch {
      /* ignore */
    }
  }, [order?._id]);

  useEffect(() => {
    fetchQueue();
    const interval = setInterval(fetchQueue, 15000);
    return () => clearInterval(interval);
  }, [fetchQueue]);

  useEffect(() => {
    if (!kioskMode || !onReset || !order?._id) return;
    const t = setTimeout(() => onReset(), 10000);
    return () => clearTimeout(t);
  }, [kioskMode, onReset, order?._id]);

  useEffect(() => {
    if (status === 'served' && onReset) {
      const timer = setTimeout(onReset, 10000);
      return () => clearTimeout(timer);
    }
  }, [status, onReset]);

  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.received;

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 py-8">
      <div className={`rounded-2xl ${cfg.bg} px-10 py-8 text-center shadow-sm`}>
        <p className="text-sm font-medium text-gray-500 uppercase tracking-wider">Your Token</p>
        <p className={`mt-2 text-6xl font-black tracking-tight ${cfg.color}`}>
          #{tokenDisplay}
        </p>
      </div>

      <div className={`mt-6 text-lg font-semibold ${cfg.color} ${cfg.animate ? 'animate-pulse' : ''}`}>
        {cfg.label}
      </div>

      {(order?.queuePosition?.position > 0 || queuePosition?.position > 0) &&
        status !== 'ready' &&
        status !== 'served' && (
        <p className="mt-2 text-sm text-gray-500">
          {(order?.queuePosition?.position ?? queuePosition?.position)} order
          {(order?.queuePosition?.position ?? queuePosition?.position) > 1 ? 's' : ''} ahead of you
        </p>
      )}

      {order?.estimatedTime && status !== 'ready' && status !== 'served' && (
        <p className="mt-1 text-sm text-gray-400">
          Est. ~{order.estimatedTime} min
        </p>
      )}

      {isTakeaway && (
        <span className="mt-3 inline-flex items-center rounded-full bg-orange-100 px-3 py-1 text-xs font-medium text-orange-700">
          Takeaway
        </span>
      )}

      {order?.items?.length > 0 && (
        <div className="mt-6 w-full max-w-xs">
          <div className="border-t border-gray-200 pt-4">
            <p className="text-xs font-medium text-gray-400 uppercase">Your order</p>
            <ul className="mt-2 space-y-1">
              {order.items.map((item, i) => (
                <li key={i} className="flex justify-between text-sm text-gray-600">
                  <span>{item.quantity}x {item.name}</span>
                  {item.variantLabel && <span className="text-xs text-gray-400">{item.variantLabel}</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
