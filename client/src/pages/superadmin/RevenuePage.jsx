import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';

const SEGMENT_LABELS = {
  cafe: 'Café', qsr: 'QSR', cloud_kitchen: 'Cloud Kitchen', restro: 'Restaurant',
  restro_hotel: 'Restro + Hotel', bar_restro: 'Bar + Restro', bar_restro_hotel: 'Bar + Hotel', other: 'Other',
};

function MetricCard({ label, value, sub }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm">
      <p className="text-[12px] font-medium uppercase tracking-wider text-gray-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-gray-900">{value}</p>
      {sub && <p className="mt-0.5 text-[13px] text-gray-400">{sub}</p>}
    </div>
  );
}

function BarSegment({ label, value, max, color }) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <div className="flex items-center gap-3">
      <span className="w-28 text-right text-[13px] text-gray-500 truncate">{label}</span>
      <div className="flex-1 h-6 rounded-full bg-black/[0.04] overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(pct, 2)}%` }} />
      </div>
      <span className="w-20 text-[13px] font-medium text-gray-700">₹{value.toLocaleString('en-IN')}</span>
    </div>
  );
}

export default function RevenuePage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/superadmin/revenue')
      .then(({ data: d }) => setData(d))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02] m-8">
        <p className="text-[15px] font-medium text-gray-400">Failed to load revenue data</p>
      </div>
    );
  }

  const snapshotMaxMrr = Math.max(...(data.snapshots || []).map((x) => x.mrr), 1);
  const segmentMax = Math.max(...Object.values(data.bySegment || {}), 1);
  const tierMax = Math.max(...Object.values(data.byTier || {}), 1);
  const TIER_COLORS = { starter: 'bg-gray-400', growth: 'bg-blue-500', pro: 'bg-violet-500', enterprise: 'bg-amber-500', custom: 'bg-emerald-500' };
  const SEG_COLORS = ['bg-orange-500', 'bg-blue-500', 'bg-emerald-500', 'bg-violet-500', 'bg-amber-500', 'bg-red-500', 'bg-cyan-500', 'bg-gray-400'];

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Revenue</h1>
        <p className="mt-1 text-[15px] text-gray-400">{data.restaurantCount} active restaurant{data.restaurantCount !== 1 ? 's' : ''}</p>
      </div>

      {/* Metric cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricCard label="MRR" value={`₹${data.mrr.toLocaleString('en-IN')}`} />
        <MetricCard label="Trial Potential" value={`₹${data.trialPotentialMrr.toLocaleString('en-IN')}`} sub="if all trials convert" />
        <MetricCard label="Overdue" value={data.overdue.length} sub={data.overdue.length > 0 ? 'need attention' : 'all clear'} />
        <MetricCard label="Restaurants" value={data.restaurantCount} />
      </div>

      {/* MRR Trend */}
      {data.snapshots.length > 0 && (
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="mb-4 text-[12px] font-medium uppercase tracking-wider text-gray-400">MRR Trend</p>
          <div className="flex items-end gap-3 h-40">
            {data.snapshots.map((s) => {
              const pct = (s.mrr / snapshotMaxMrr) * 100;
              return (
                <div key={s.month} className="flex flex-1 flex-col items-center gap-1">
                  <span className="text-[11px] font-medium text-gray-500">₹{Math.round(s.mrr / 1000)}k</span>
                  <div className="w-full rounded-t-lg bg-gray-900" style={{ height: `${Math.max(pct, 4)}%` }} />
                  <span className="text-[10px] text-gray-400">{s.month.slice(5)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* By Segment */}
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="mb-4 text-[12px] font-medium uppercase tracking-wider text-gray-400">Revenue by Segment</p>
          <div className="space-y-2">
            {Object.entries(data.bySegment || {}).map(([seg, val], i) => (
              <BarSegment key={seg} label={SEGMENT_LABELS[seg] || seg} value={val} max={segmentMax} color={SEG_COLORS[i % SEG_COLORS.length]} />
            ))}
            {Object.keys(data.bySegment || {}).length === 0 && (
              <p className="text-[13px] text-gray-300">No data</p>
            )}
          </div>
        </div>

        {/* By Tier */}
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="mb-4 text-[12px] font-medium uppercase tracking-wider text-gray-400">Revenue by Plan Tier</p>
          <div className="space-y-2">
            {Object.entries(data.byTier || {}).map(([tier, val]) => (
              <BarSegment key={tier} label={tier.charAt(0).toUpperCase() + tier.slice(1)} value={val} max={tierMax} color={TIER_COLORS[tier] || 'bg-gray-400'} />
            ))}
            {Object.keys(data.byTier || {}).length === 0 && (
              <p className="text-[13px] text-gray-300">No data</p>
            )}
          </div>
        </div>
      </div>

      {/* Overdue List */}
      {data.overdue.length > 0 && (
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="mb-4 text-[12px] font-medium uppercase tracking-wider text-red-500">Overdue Restaurants ({data.overdue.length})</p>
          <div className="space-y-2">
            {data.overdue.map((r) => (
              <div key={r._id} className="flex items-center justify-between rounded-xl bg-red-500/5 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-gray-900">{r.name}</p>
                  <p className="text-[12px] text-gray-400">{r.segment} · {r.plan?.tier} · Period ended {new Date(r.plan?.currentPeriodEndsAt).toLocaleDateString('en-IN')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    r.paymentStatus === 'grace' ? 'bg-red-500/10 text-red-600' : 'bg-amber-500/10 text-amber-600'
                  }`}>{r.paymentStatus}</span>
                  <button onClick={() => navigate(`/superadmin/restaurants/${r._id}`)}
                    className="rounded-full bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-600 transition hover:bg-black/[0.06]">
                    View
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
