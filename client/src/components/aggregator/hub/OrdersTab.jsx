import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import * as api from '../../../api/aggregator.js';

const STATUS_TONE = {
  received: 'bg-blue-50 text-blue-700',
  preparing: 'bg-amber-50 text-amber-700',
  ready: 'bg-emerald-50 text-emerald-700',
  out_for_delivery: 'bg-indigo-50 text-indigo-700',
  delivered: 'bg-gray-100 text-gray-600',
  served: 'bg-gray-100 text-gray-600',
  cancelled: 'bg-rose-50 text-rose-700',
  rejected: 'bg-rose-50 text-rose-700',
};

function formatMoney(n) {
  if (n == null) return '—';
  return `₹${Number(n).toLocaleString('en-IN')}`;
}

export default function OrdersTab({ restaurantId }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { data } = await api.listAggregatorOrders(restaurantId, { limit: 50 });
      setOrders(data.orders || []);
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to load orders');
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="rounded-lg border bg-white">
      <div className="p-4 border-b flex items-center justify-between">
        <h3 className="font-semibold">Recent Swiggy / Zomato orders</h3>
        <button onClick={load} disabled={loading} className="px-3 py-1 border rounded text-sm disabled:opacity-60">
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {error && <div className="p-4 text-red-600 text-sm">{error}</div>}
      {!loading && !error && orders.length === 0 && (
        <div className="p-6 text-gray-500 text-sm">No aggregator orders yet.</div>
      )}
      {orders.length > 0 && (
        <div className="divide-y">
          {orders.map((o) => {
            const tone = STATUS_TONE[o.status] || 'bg-gray-100 text-gray-700';
            return (
              <Link
                key={o._id}
                to={`/orders?search=${encodeURIComponent(o.orderNumber || '')}`}
                className="flex items-center gap-3 p-3 text-sm hover:bg-gray-50"
              >
                <div className="w-20 font-mono text-gray-900">{o.orderNumber}</div>
                <span className="text-xs uppercase text-gray-500 w-16">{o.source}</span>
                <span className="text-xs font-mono text-gray-400 truncate flex-1">
                  {o.externalOrderId || '—'}
                </span>
                <span className="text-xs text-gray-500 w-16 text-right">
                  {(o.items?.length || 0)} item{(o.items?.length || 0) === 1 ? '' : 's'}
                </span>
                <span className="text-sm font-medium w-20 text-right">{formatMoney(o.total)}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full capitalize ${tone}`}>{o.status}</span>
                <span className="text-xs text-gray-400 w-32 text-right">
                  {new Date(o.createdAt).toLocaleString()}
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
