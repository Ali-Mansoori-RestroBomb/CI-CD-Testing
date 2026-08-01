import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getOrderDetail, markDelivered, markPickedUp } from '../api.js';

export default function OrderDetailPage() {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!orderId) return;
    getOrderDetail(orderId)
      .then(setOrder)
      .catch((err) => setError(err.message || 'Failed to load'))
      .finally(() => setLoading(false));
  }, [orderId]);

  const handlePickedUp = () => {
    if (!orderId || order?.status !== 'ready') return;
    setPicking(true);
    setError('');
    markPickedUp(orderId)
      .then((updated) => setOrder(updated))
      .catch((err) => setError(err.message || 'Failed to update'))
      .finally(() => setPicking(false));
  };

  const handleMarkDelivered = () => {
    if (!orderId || order?.status !== 'out_for_delivery') return;
    setMarking(true);
    setError('');
    markDelivered(orderId)
      .then(() => {
        setOrder((o) => (o ? { ...o, status: 'delivered' } : o));
      })
      .catch((err) => setError(err.message || 'Failed to update'))
      .finally(() => setMarking(false));
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100">
        <p className="text-gray-500">Loading…</p>
      </div>
    );
  }
  if (error && !order) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gray-100 px-4">
        <p className="text-red-600">{error}</p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="mt-4 text-primary-600 hover:underline"
        >
          Back to list
        </button>
      </div>
    );
  }
  if (!order) return null;

  const phone = order.delivery?.phone || order.customerPhone;
  const address = order.delivery?.address || '—';
  const landmark = order.delivery?.landmark;

  return (
    <div className="min-h-screen bg-gray-100">
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-gray-600 hover:text-gray-900"
            aria-label="Back"
          >
            ← Back
          </button>
          <h1 className="text-lg font-semibold text-gray-900">Order #{order.tokenNumber ?? order.orderNumber}</h1>
        </div>
      </header>

      <main className="p-4">
        {error && (
          <div className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        <div className="space-y-4">
          <section className="rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="mb-2 text-sm font-semibold text-gray-700">Delivery address</h2>
            <p className="text-gray-900">{address}</p>
            {landmark && <p className="mt-1 text-sm text-gray-600">Landmark: {landmark}</p>}
            {phone && (
              <a
                href={`tel:${phone}`}
                className="mt-2 inline-block rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"
              >
                Call {phone}
              </a>
            )}
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="mb-2 text-sm font-semibold text-gray-700">Items</h2>
            <ul className="space-y-2">
              {(order.items || []).map((item, idx) => (
                <li key={idx} className="flex justify-between text-sm">
                  <span>
                    {item.name} × {item.quantity}
                  </span>
                  {item.price != null && (
                    <span className="text-gray-600">
                      ₹{((item.price || 0) * (item.quantity || 0)).toFixed(2)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {order.total != null && (
              <p className="mt-2 border-t border-gray-100 pt-2 text-right font-medium text-gray-900">
                Total: ₹{order.total.toFixed(2)}
              </p>
            )}
          </section>

          {order.status === 'ready' && (
            <button
              type="button"
              onClick={handlePickedUp}
              disabled={picking}
              className="w-full rounded-xl bg-primary-600 py-3 font-medium text-white hover:bg-primary-700 disabled:opacity-60"
            >
              {picking ? '…' : 'Picked up — start delivery'}
            </button>
          )}
          {['received', 'preparing'].includes(order.status) && (
            <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-center text-gray-500">
              Waiting for the kitchen
            </div>
          )}

          {order.status === 'out_for_delivery' && (
            <button
              type="button"
              onClick={handleMarkDelivered}
              disabled={marking}
              className="w-full rounded-xl bg-green-600 py-3 font-medium text-white hover:bg-green-700 disabled:opacity-60"
            >
              {marking ? '…' : 'Mark as delivered'}
            </button>
          )}
          {order.status === 'delivered' && (
            <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-center text-green-800">
              Delivered
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
