import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';

function daysUntil(dateStr) {
  if (!dateStr) return null;
  return Math.round((new Date(dateStr) - Date.now()) / 86400000);
}

export default function MarketingKitLeadsPage() {
  const [leads, setLeads] = useState(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    axios
      .get('/superadmin/marketing-kits/hot-leads')
      .then(({ data }) => setLeads(data.leads))
      .catch(() => setError('Could not load leads.'));
  }, []);

  const tone = (score) => (score >= 60 ? 'bg-green-100 text-green-700' : score >= 20 ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500');

  return (
    <div className="mx-auto max-w-5xl p-4">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Marketing Kit — upsell candidates</h1>
          <p className="mt-1 text-sm text-gray-500">
            Kit restaurants ranked by engagement. The top of the list are ripe for the full-plan pitch — active, capturing customers, redeeming rewards.
          </p>
        </div>
        <button
          onClick={() => navigate('/superadmin/marketing-kits/new')}
          className="flex h-9 flex-shrink-0 items-center gap-2 rounded-full bg-gray-900 px-5 text-[13px] font-medium text-white transition-all hover:bg-gray-800 hover:shadow-lg hover:shadow-gray-900/20 active:scale-[0.97]"
        >
          <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
          New Marketing Kit
        </button>
      </div>
      {error ? <p className="mt-4 text-sm text-red-500">{error}</p> : null}

      {!leads ? (
        <p className="mt-6 text-sm text-gray-400">Loading…</p>
      ) : leads.length === 0 ? (
        <p className="mt-6 text-sm text-gray-500">No Marketing Kit restaurants yet.</p>
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-400">
                <th className="py-2 pr-3">Restaurant</th>
                <th className="px-3">Score</th>
                <th className="px-3">Scans 30d</th>
                <th className="px-3">Customers</th>
                <th className="px-3">Opt-ins</th>
                <th className="px-3">Redeemed</th>
                <th className="px-3">Reviews</th>
                <th className="px-3">Renews</th>
                <th className="px-3">Contact</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => {
                const d = daysUntil(l.renewsAt);
                return (
                  <tr key={l.restaurantId} className="border-b border-gray-100">
                    <td className="py-2 pr-3">
                      <p className="font-semibold text-gray-900">{l.name}</p>
                      <p className="text-xs text-gray-400">{l.ownerName}</p>
                    </td>
                    <td className="px-3"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone(l.score)}`}>{l.score}</span></td>
                    <td className="px-3 tabular-nums">{l.scans30d}</td>
                    <td className="px-3 tabular-nums">{l.customers}</td>
                    <td className="px-3 tabular-nums">{l.optIns}</td>
                    <td className="px-3 tabular-nums font-semibold text-gray-900">{l.redeemed}</td>
                    <td className="px-3 tabular-nums">{l.reviews}</td>
                    <td className="px-3 text-xs text-gray-500">{d == null ? '—' : `${d}d`}</td>
                    <td className="px-3">
                      <div className="flex gap-2">
                        {l.ownerPhone ? (
                          <a href={`https://wa.me/91${l.ownerPhone.replace(/\D/g, '').slice(-10)}`} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">WhatsApp</a>
                        ) : null}
                        {l.ownerPhone ? <a href={`tel:${l.ownerPhone}`} className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">Call</a> : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
