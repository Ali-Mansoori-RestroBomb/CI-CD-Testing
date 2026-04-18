import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

function fmtAgo(iso) {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 0) return '—';
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s ago`;
  if (ms < 3600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3600_000)}h ago`;
  return `${Math.floor(ms / 86_400_000)}d ago`;
}

export default function DynoHealthPanel() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let cancelled = false;
    axios.get('/superadmin/aggregator/health')
      .then(({ data: d }) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) setErr(e.response?.data?.error || 'Failed to load'); });
    return () => { cancelled = true; };
  }, []);

  if (err) return <div className="text-red-600">{err}</div>;
  if (!data) return <div>Loading…</div>;

  const connected = data.connected || [];
  const counts = data.alertCounts24h || [];

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-bold mb-2">Connected restaurants ({connected.length})</h2>
        {connected.length === 0 ? (
          <p className="text-sm text-gray-500">No restaurants currently connected.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-left">
                  <th className="p-2">Restaurant</th>
                  <th className="p-2">Swiggy</th>
                  <th className="p-2">Last Swiggy webhook</th>
                  <th className="p-2">Zomato</th>
                  <th className="p-2">Last Zomato webhook</th>
                </tr>
              </thead>
              <tbody>
                {connected.map((r) => (
                  <tr key={r.restaurantId} className="border-t">
                    <td className="p-2 font-medium">{r.name || r.restaurantId}</td>
                    <td className="p-2">{r.swiggyConfigured ? '●' : '—'}</td>
                    <td className="p-2 text-gray-600">{fmtAgo(r.lastSwiggyWebhook)}</td>
                    <td className="p-2">{r.zomatoConfigured ? '●' : '—'}</td>
                    <td className="p-2 text-gray-600">{fmtAgo(r.lastZomatoWebhook)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div>
        <h2 className="font-bold mb-2">Alerts (last 24h)</h2>
        {counts.length === 0 ? (
          <p className="text-sm text-gray-500">No alerts in the last 24 hours.</p>
        ) : (
          <ul className="text-sm space-y-1">
            {counts.map((a) => (
              <li key={a._id}><span className="font-mono">{a._id}</span>: {a.count}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
