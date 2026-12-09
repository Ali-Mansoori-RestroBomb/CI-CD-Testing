import { useState, useEffect } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { fetchPnlReport, downloadPnlReport } from '../../api/reports.js';
import PnlSimpleView from '../../components/owner/pnl/PnlSimpleView.jsx';
import PnlDetailedView from '../../components/owner/pnl/PnlDetailedView.jsx';
import PnlManualAdjustments from '../../components/owner/pnl/PnlManualAdjustments.jsx';

const ymd = (d) => d.toISOString().slice(0, 10);
function presetRange(preset) {
  const now = new Date(); const y = now.getFullYear(); const m = now.getMonth();
  if (preset === 'thisMonth') return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) };
  if (preset === 'lastMonth') return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
  if (preset === 'thisFy') { const s = m >= 3 ? y : y - 1; return { from: `${s}-04-01`, to: `${s + 1}-03-31` }; }
  if (preset === 'lastFy') { const s = (m >= 3 ? y : y - 1) - 1; return { from: `${s}-04-01`, to: `${s + 1}-03-31` }; }
  return { from: ymd(now), to: ymd(now) };
}
const PRESETS = [
  { id: 'lastMonth', label: 'Last month' }, { id: 'thisMonth', label: 'This month' },
  { id: 'thisFy', label: 'This FY' }, { id: 'lastFy', label: 'Last FY' }, { id: 'custom', label: 'Custom' },
];

export default function ReportsPnlPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const defaultView = localStorage.getItem('pnl_view') || (user?.role === 'accountant' ? 'detailed' : 'simple');

  const [view, setView] = useState(defaultView);
  const [preset, setPreset] = useState('thisMonth');
  const initial = presetRange('thisMonth');
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [compare, setCompare] = useState(true);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  function applyPreset(p) {
    setPreset(p);
    if (p !== 'custom') { const r = presetRange(p); setFrom(r.from); setTo(r.to); }
  }
  function chooseView(v) { setView(v); localStorage.setItem('pnl_view', v); }

  useEffect(() => {
    if (!restaurantId || !from || !to) return;
    let cancelled = false;
    setLoading(true); setError(null);
    fetchPnlReport(restaurantId, from, to, compare)
      .then((d) => { if (!cancelled) setReport(d); })
      .catch((e) => { if (!cancelled) { setError(e?.response?.data?.error || e.message); setReport(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [restaurantId, from, to, compare, refreshKey]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button key={p.id} onClick={() => applyPreset(p.id)} className={`px-3 py-1 rounded text-sm ${preset === p.id ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{p.label}</button>
        ))}
        {preset === 'custom' && (
          <span className="flex items-center gap-1 text-sm">
            <input type="date" value={from} max={ymd(new Date())} onChange={(e) => setFrom(e.target.value)} className="border rounded px-2 py-1" />
            <span>to</span>
            <input type="date" value={to} min={from || undefined} max={ymd(new Date())} onChange={(e) => setTo(e.target.value)} className="border rounded px-2 py-1" />
          </span>
        )}
      </div>

      <div className="flex items-center justify-between max-md:flex-col max-md:items-stretch max-md:gap-3">
        <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden max-md:self-start">
          <button onClick={() => chooseView('simple')} className={`px-4 py-1.5 text-sm max-md:min-h-[40px] ${view === 'simple' ? 'bg-primary-600 text-white' : 'bg-white text-gray-700'}`}>Simple</button>
          <button onClick={() => chooseView('detailed')} className={`px-4 py-1.5 text-sm max-md:min-h-[40px] ${view === 'detailed' ? 'bg-primary-600 text-white' : 'bg-white text-gray-700'}`}>Detailed</button>
        </div>
        <div className="flex items-center gap-3 max-md:w-full max-md:justify-between">
          <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />Compare</label>
          <div className="flex items-center gap-3">
            <button onClick={() => downloadPnlReport(restaurantId, from, to, 'csv')} className="text-sm text-primary-600">Export CSV</button>
            <button onClick={() => downloadPnlReport(restaurantId, from, to, 'pdf')} className="text-sm text-primary-600">Export PDF</button>
          </div>
        </div>
      </div>

      {loading && <div className="text-sm text-gray-500">Loading...</div>}
      {error && <div className="text-sm text-red-600">{error}</div>}
      {report && !loading && (view === 'simple' ? <PnlSimpleView report={report} /> : <PnlDetailedView report={report} />)}

      {view === 'detailed' && (
        <PnlManualAdjustments restaurantId={restaurantId} from={from} to={to} onChange={() => setRefreshKey((k) => k + 1)} />
      )}
    </div>
  );
}
