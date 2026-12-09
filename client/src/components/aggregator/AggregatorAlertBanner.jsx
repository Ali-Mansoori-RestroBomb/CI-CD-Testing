import { useEffect, useState, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';

// 1
const LABELS = {
  unmapped_item: 'Unmapped item from a Swiggy/Zomato order',
  auto_cancelled: 'Order auto-cancelled (no response within 2 min)',
  sync_failed: 'Failed to sync with Swiggy/Zomato',
  parse_failed: 'Unable to read a Dyno payload',
  orphan_webhook: 'Received an order for an unknown resId',
  outlet_paused: 'Outlet paused',
};

export default function AggregatorAlertBanner({ restaurantId, onFix }) {
  const [alerts, setAlerts] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/aggregator/alerts`);
      setAlerts(data.alerts || []);
    } catch {
      setAlerts([]);
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  const dismissAll = async () => {
    setBusy(true);
    try {
      await Promise.all(alerts.map((a) =>
        axios.post(`/restaurants/${restaurantId}/aggregator/alerts/${a._id}/dismiss`).catch(() => {})
      ));
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (alerts.length === 0) return null;
  const byType = alerts.reduce((acc, a) => { acc[a.type] = (acc[a.type] || 0) + 1; return acc; }, {});

  return (
    <div className="rounded-lg border border-yellow-300 bg-yellow-50 p-3 flex items-start gap-3">
      <div className="flex-1">
        <p className="font-medium text-yellow-900">Aggregator alerts</p>
        <ul className="mt-1 text-sm text-yellow-900 space-y-1">
          {Object.entries(byType).map(([type, count]) => (
            <li key={type}>• {LABELS[type] || type} — {count}</li>
          ))}
        </ul>
      </div>
      {byType.unmapped_item && onFix && (
        <button onClick={onFix} className="px-3 py-1 bg-yellow-600 text-white rounded text-sm">Fix mappings</button>
      )}
      <button
        onClick={dismissAll}
        disabled={busy}
        className="text-yellow-900 text-sm underline disabled:opacity-60"
      >
        {busy ? 'Dismissing…' : 'Dismiss all'}
      </button>
    </div>
  );
}
