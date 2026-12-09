/**
 * Channel mix — Dine-in / Delivery / Counter / Room service.
 * Horizontal stacked bar + legend. Hides a channel entirely if zero.
 */

const CHANNEL_META = {
  dine_in: { label: 'Dine-in', color: 'bg-primary-500' },
  delivery: { label: 'Delivery', color: 'bg-sky-500' },
  counter: { label: 'Counter', color: 'bg-amber-500' },
  room: { label: 'Room service', color: 'bg-violet-500' },
};

const formatMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

export default function ChannelBreakdown({ byChannel }) {
  const entries = Object.entries(byChannel || {}).map(([key, v]) => ({
    key,
    label: CHANNEL_META[key]?.label || key,
    color: CHANNEL_META[key]?.color || 'bg-gray-400',
    orders: v?.orders || 0,
    revenue: v?.revenue || 0,
  }));
  const total = entries.reduce((sum, e) => sum + e.revenue, 0);
  const visible = entries.filter((e) => e.orders > 0 || e.revenue > 0);

  if (total <= 0 || visible.length === 0) {
    return (
      <div className="rounded-xl border border-gray-100 bg-gray-50 p-4 text-sm text-gray-500">
        No channel data yet today.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-card max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-gray-900">Channel mix</h3>
        <span className="text-xs text-gray-500">{formatMoney(total)} total</span>
      </div>

      {/* Stacked bar */}
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-gray-100">
        {visible.map((e) => {
          const pct = total > 0 ? (e.revenue / total) * 100 : 0;
          if (pct <= 0) return null;
          return (
            <div
              key={e.key}
              className={`h-full ${e.color}`}
              style={{ width: `${pct}%` }}
              title={`${e.label}: ${formatMoney(e.revenue)} (${pct.toFixed(1)}%)`}
            />
          );
        })}
      </div>

      {/* Legend */}
      <ul className="mt-3 grid gap-2 text-xs text-gray-600 sm:grid-cols-2">
        {visible.map((e) => {
          const pct = total > 0 ? (e.revenue / total) * 100 : 0;
          return (
            <li key={e.key} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${e.color}`} />
                <span className="font-medium text-gray-700">{e.label}</span>
                <span className="text-gray-400">·</span>
                <span>{e.orders} ord</span>
              </span>
              <span className="tabular-nums text-gray-600">
                {formatMoney(e.revenue)}
                <span className="ml-1 text-gray-400">({pct.toFixed(0)}%)</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
