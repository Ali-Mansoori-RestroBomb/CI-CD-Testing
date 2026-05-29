import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getFirstPulse } from '../../../api/connect.js';

function formatInr(amount) {
  if (amount == null) return '—';
  return '₹' + Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

function formatHour(h) {
  if (h == null) return '—';
  const period = h >= 12 ? 'PM' : 'AM';
  const display = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${display}:00 ${period}`;
}

export default function ConnectFirstPulsePage() {
  const [pulse, setPulse] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getFirstPulse()
      .then((p) => { if (!cancelled) setPulse(p); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, []);

  if (error) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10">
        <h1 className="text-2xl font-semibold">Could not load your first Pulse</h1>
        <p className="mt-3 text-slate-600">Please try again from your dashboard.</p>
        <Link to="/dashboard" className="inline-block mt-6 px-4 py-2 rounded-lg bg-emerald-600 text-white">
          Open your dashboard →
        </Link>
      </div>
    );
  }

  if (!pulse) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10 text-center">
        <p className="text-lg text-slate-600">Looking at your last two years…</p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <p className="text-sm text-emerald-600 font-medium">All done!</p>
      <h1 className="text-3xl font-semibold mt-1">Here's what we found</h1>
      <p className="mt-2 text-slate-600">
        We looked at the last {pulse.daysCovered} days of your business. Quick highlights:
      </p>

      <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card title="Total revenue" value={formatInr(pulse.revenueTotal)} />
        <Card title="Orders" value={`${(pulse.orderCount || 0).toLocaleString('en-IN')} orders`} />
        {pulse.topItem && <Card title="Top item" value={pulse.topItem.name} sub={`${pulse.topItem.count.toLocaleString('en-IN')} sold`} />}
        {pulse.busiestDay && <Card title="Busiest day" value={pulse.busiestDay} />}
        {pulse.busiestHour != null && <Card title="Busiest hour" value={formatHour(pulse.busiestHour)} />}
      </div>

      {pulse.forecast && (
        <div className="mt-8 p-4 rounded-xl bg-emerald-50 border border-emerald-200">
          <p className="text-sm text-emerald-900 font-medium">📈 Looking ahead</p>
          <p className="text-sm text-emerald-800 mt-1">A short forecast based on this data is on your dashboard.</p>
        </div>
      )}

      <Link
        to="/dashboard"
        className="inline-block mt-10 px-5 py-3 rounded-xl bg-emerald-600 text-white font-medium hover:bg-emerald-700"
      >
        Open your dashboard →
      </Link>
    </div>
  );
}

function Card({ title, value, sub }) {
  return (
    <div className="p-4 rounded-xl border border-slate-200 bg-white">
      <p className="text-xs uppercase text-slate-500">{title}</p>
      <p className="text-xl font-semibold mt-1 text-slate-900">{value}</p>
      {sub && <p className="text-xs text-slate-500 mt-1">{sub}</p>}
    </div>
  );
}
