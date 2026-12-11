import { useCallback, useEffect, useState } from 'react';
import * as api from '../../../api/aggregator.js';

const LABELS = {
  unmapped_item: 'Unmapped item',
  auto_cancelled: 'Auto-cancelled',
  sync_failed: 'Sync failed',
  parse_failed: 'Parse failed',
  orphan_webhook: 'Orphan webhook',
  outlet_paused: 'Outlet paused',
  duplicate_order: 'Duplicate order',
  outbound_failed: 'Outbound sync failed',
};

const FILTERS = [
  { key: 'open', label: 'Open' },
  { key: 'dismissed', label: 'Dismissed' },
  { key: 'all', label: 'All' },
];

export default function AlertsTab({ restaurantId, onFixMapping }) {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('open');
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.listAlerts(restaurantId, filter);
      setAlerts(data.alerts || []);
    } catch {
      setAlerts([]);
    } finally {
      setLoading(false);
    }
  }, [restaurantId, filter]);

  useEffect(() => { load(); }, [load]);

  const dismiss = async (id) => {
    setBusy(id);
    try {
      await api.dismissAlert(restaurantId, id);
      await load();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border bg-white">
      <div className="p-4 border-b flex items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium ${filter === f.key ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
          >
            {f.label}
          </button>
        ))}
        <span className="ml-auto text-sm text-gray-500">{alerts.length} {filter !== 'all' ? filter : ''} alert{alerts.length === 1 ? '' : 's'}</span>
      </div>
      <div className="divide-y">
        {loading && <div className="p-6 text-gray-500">Loading…</div>}
        {!loading && alerts.length === 0 && (
          <div className="p-6 text-gray-500">No alerts.</div>
        )}
        {!loading && alerts.map((a) => (
          <div key={a._id} className="flex items-center gap-3 p-3 text-sm">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium text-gray-900">{LABELS[a.type] || a.type}</span>
                {a.vendor && <span className="text-xs uppercase text-gray-500">{a.vendor}</span>}
                <span className="text-xs text-gray-400">{new Date(a.createdAt).toLocaleString()}</span>
              </div>
              {a.payload && (
                <p className="text-xs text-gray-500 truncate mt-0.5">
                  {typeof a.payload === 'string' ? a.payload : JSON.stringify(a.payload).slice(0, 160)}
                </p>
              )}
            </div>
            {a.type === 'unmapped_item' && onFixMapping && !a.dismissedAt && (
              <button
                onClick={() => onFixMapping(a.vendor)}
                className="px-3 py-1 bg-primary-600 text-white rounded text-xs"
              >
                Fix mapping
              </button>
            )}
            {!a.dismissedAt && (
              <button
                onClick={() => dismiss(a._id)}
                disabled={busy === a._id}
                className="px-3 py-1 border rounded text-xs disabled:opacity-60"
              >
                {busy === a._id ? 'Dismissing…' : 'Dismiss'}
              </button>
            )}
            {a.dismissedAt && (
              <span className="text-xs text-gray-400">Dismissed {new Date(a.dismissedAt).toLocaleDateString()}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
