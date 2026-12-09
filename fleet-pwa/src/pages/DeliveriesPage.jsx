import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getMyDeliveries, logout, getPushConfig, savePushSubscription } from '../api.js';
import { useAuth } from '../App.jsx';
import { useRiderSocket } from '../useRiderSocket.js';
import { enableRiderPush, isPushSupported, pushPermission } from '../push.js';
import usePullToRefresh from '../hooks/usePullToRefresh.js';
import PullIndicator from '../components/PullIndicator.jsx';

export default function DeliveriesPage() {
  const navigate = useNavigate();
  const { setAuthed } = useAuth();
  const [data, setData] = useState({ orders: [], restaurantName: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Returns the promise: pull-to-refresh races it against the 10s cap, so the arrow
  // has to spin until the rider's request actually lands rather than for the 400ms
  // floor. This is the rider app — that request is the slowest we serve.
  const fetchOrders = useCallback(() => {
    return getMyDeliveries()
      .then(setData)
      .catch((err) => setError(err.message || 'Failed to load'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchOrders();
    const id = setInterval(fetchOrders, 15000);
    return () => clearInterval(id);
  }, [fetchOrders]);

  const pull = usePullToRefresh(fetchOrders);

  // Live: refetch immediately on any event, and flag a new assignment so the
  // rider notices without having to be reading the screen.
  const [flash, setFlash] = useState(null);
  const [pushState, setPushState] = useState(() => pushPermission());
  useRiderSocket((ev) => {
    fetchOrders();
    if (ev?.kind === 'assigned') {
      setFlash(ev.tokenNumber != null ? `#${ev.tokenNumber}` : (ev.orderNumber || 'New order'));
      setTimeout(() => setFlash(null), 6000);
    }
  });

  const handleLogout = () => {
    logout().then(() => {
      setAuthed(false);
      navigate('/login', { replace: true });
    });
  };

  // Assigned but still at the counter — the rider has to collect these before they move.
  const toCollect = (data.orders || []).filter((o) => ['received', 'preparing', 'ready'].includes(o.status));
  const active = (data.orders || []).filter((o) => o.status === 'out_for_delivery');
  const delivered = (data.orders || []).filter((o) => o.status === 'delivered');

  return (
    <div className="min-h-screen bg-gray-100">
      <PullIndicator state={pull.state} distance={pull.distance} />
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white px-4 py-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold text-gray-900">My deliveries</h1>
            {data.restaurantName && (
              <p className="text-sm text-gray-500">{data.restaurantName}</p>
            )}
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="text-sm text-gray-600 hover:text-gray-900"
          >
            Log out
          </button>
        </div>
      </header>

      <main className="p-4">
        {flash && (
          <div className="mb-4 rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-center font-semibold text-amber-800">
            New delivery assigned — {flash}
          </div>
        )}
        {isPushSupported() && pushState === 'default' && (
          <button
            type="button"
            onClick={() => {
              enableRiderPush(getPushConfig, savePushSubscription)
                .then((r) => {
                  setPushState(pushPermission());
                  if (!r.ok) setError(r.error);
                })
                .catch((err) => setError(err.message || 'Could not enable alerts'));
            }}
            className="mb-4 w-full rounded-xl bg-primary-600 py-3 font-medium text-white hover:bg-primary-700"
          >
            Turn on delivery alerts
          </button>
        )}
        {error && (
          <div className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}
        {loading ? (
          <div className="py-8 text-center text-gray-500">Loading…</div>
        ) : (data.orders || []).length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-gray-500">
            No deliveries assigned yet. You will see orders here when the restaurant assigns you.
          </div>
        ) : (
          <div className="space-y-4">
            {toCollect.length > 0 && (
              <section>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-amber-600">
                  To collect
                </h2>
                <ul className="space-y-2">
                  {toCollect.map((order) => (
                    <li
                      key={order._id}
                      onClick={() => navigate(`/orders/${order._id}`)}
                      className="cursor-pointer rounded-xl border-2 border-amber-200 bg-white p-4 shadow-sm transition hover:border-amber-400"
                    >
                      <div className="flex justify-between">
                        <span className="font-medium text-gray-900">#{order.tokenNumber ?? order.orderNumber}</span>
                        <span className="text-xs text-amber-600">
                          {order.status === 'ready' ? 'Ready — collect' : 'Kitchen preparing'}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm text-gray-600">{order.delivery?.address || '—'}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {active.length > 0 && (
              <section>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-primary-600">
                  Out for delivery
                </h2>
                <ul className="space-y-2">
                  {active.map((order) => (
                    <li
                      key={order._id}
                      onClick={() => navigate(`/orders/${order._id}`)}
                      className="cursor-pointer rounded-xl border-2 border-primary-200 bg-white p-4 shadow-sm transition hover:border-primary-400"
                    >
                      <div className="flex justify-between">
                        <span className="font-medium text-gray-900">#{order.tokenNumber ?? order.orderNumber}</span>
                        <span className="text-xs text-primary-600">Tap for details</span>
                      </div>
                      <p className="mt-1 truncate text-sm text-gray-600">
                        {order.delivery?.address || '—'}
                      </p>
                      {order.customerPhone && (
                        <p className="mt-0.5 text-xs text-gray-500">{order.customerPhone}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {delivered.length > 0 && (
              <section>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">
                  Delivered
                </h2>
                <ul className="space-y-2">
                  {delivered.map((order) => (
                    <li
                      key={order._id}
                      onClick={() => navigate(`/orders/${order._id}`)}
                      className="cursor-pointer rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition hover:bg-gray-50"
                    >
                      <div className="flex justify-between">
                        <span className="font-medium text-gray-900">#{order.tokenNumber ?? order.orderNumber}</span>
                        <span className="text-xs text-gray-400">Delivered</span>
                      </div>
                      <p className="mt-1 truncate text-sm text-gray-600">
                        {order.delivery?.address || '—'}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
