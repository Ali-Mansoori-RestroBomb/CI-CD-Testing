import { Link } from 'react-router-dom';
import Button from '../ui/Button.jsx';

/**
 * Owner dashboard — yesterday’s Daily Pulse metrics (digest / Brain).
 * `pulse` is the JSON from GET /restaurants/:id/brain/pulse (flat shape).
 */
export default function DailyPulseCard({ pulse, canAnalytics = false, canInventory = false }) {
  if (!pulse) return null;

  const hasOrders = (pulse.order_count ?? 0) > 0;
  const hasNarrative =
    pulse.summary ||
    (pulse.highlights && pulse.highlights.length > 0) ||
    (pulse.actions && pulse.actions.length > 0);
  const invWarnings = Array.isArray(pulse.inventory_warnings) ? pulse.inventory_warnings : [];
  const hasInventoryWarnings = invWarnings.length > 0;

  if (!hasOrders && !hasNarrative && !hasInventoryWarnings) return null;

  const deltaPositive = pulse.revenue_delta_pct == null ? null : pulse.revenue_delta_pct >= 0;

  return (
    <div className="mb-8 rounded-2xl border border-violet-100 bg-gradient-to-br from-violet-50/90 to-indigo-50/80 p-5 shadow-card">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-violet-600">Daily Pulse</p>
          <p className="text-sm text-gray-600">{pulse.date || '—'}</p>
        </div>
        <span className="text-2xl leading-none" aria-hidden>
          🧠
        </span>
      </div>

      {hasOrders && (
        <div className="mb-4 grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-white/90 p-3 text-center shadow-sm">
            <p className="text-xl font-bold text-gray-900">
              ₹{Math.round(Number(pulse.revenue) || 0).toLocaleString('en-IN')}
            </p>
            <p className="text-xs text-gray-500">Revenue</p>
            {pulse.revenue_delta_pct != null && (
              <p
                className={`mt-0.5 text-xs font-medium ${deltaPositive ? 'text-green-600' : 'text-red-600'}`}
              >
                {deltaPositive ? '▲' : '▼'} {Math.abs(pulse.revenue_delta_pct)}% vs week
              </p>
            )}
          </div>
          <div className="rounded-xl bg-white/90 p-3 text-center shadow-sm">
            <p className="text-xl font-bold text-gray-900">{pulse.order_count}</p>
            <p className="text-xs text-gray-500">Orders</p>
          </div>
          <div className="rounded-xl bg-white/90 p-3 text-center shadow-sm">
            <p className="text-xl font-bold text-gray-900">{pulse.avg_star_rating ?? '—'}</p>
            <p className="text-xs text-gray-500">Avg rating</p>
          </div>
        </div>
      )}

      {pulse.top_items?.length > 0 && (
        <div className="mb-3">
          <p className="mb-1.5 text-xs font-semibold text-gray-600">Top dishes</p>
          <div className="flex flex-wrap gap-1.5">
            {pulse.top_items.slice(0, 3).map((d, i) => (
              <span
                key={`${d.name}-${i}`}
                className="rounded-full border border-white/80 bg-white/90 px-2.5 py-1 text-xs text-gray-800 shadow-sm"
              >
                {d.name} · {d.quantity}
              </span>
            ))}
          </div>
        </div>
      )}

      {pulse.dead_hours?.length > 0 && (
        <p className="mb-3 text-xs text-gray-600">
          <span className="font-semibold text-gray-700">Slow slots (recent week): </span>
          {pulse.dead_hours.slice(0, 2).join(', ')}
        </p>
      )}

      {hasInventoryWarnings && (
        <div className="mb-4 rounded-xl border border-amber-200/90 bg-amber-50/90 px-3 py-2.5">
          <p className="text-xs font-semibold text-amber-900">Inventory (from that day)</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-950/90">
            {invWarnings.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          {canInventory && (
            <Link to="/inventory" className="mt-2 inline-block text-xs font-medium text-amber-800 underline">
              Open inventory
            </Link>
          )}
        </div>
      )}

      {pulse.summary && (
        <p className="mb-4 whitespace-pre-wrap text-sm leading-relaxed text-gray-800">{pulse.summary}</p>
      )}

      {pulse.highlights && pulse.highlights.length > 0 && (
        <div className="mb-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-600">Highlights</h4>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-sm text-gray-800">
            {pulse.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      )}

      {pulse.actions?.[0] && (
        <div className="rounded-xl bg-violet-100/80 px-3 py-2.5">
          <p className="text-xs font-semibold text-violet-800">Action for today</p>
          <p className="mt-0.5 text-sm text-violet-900">{pulse.actions[0]}</p>
        </div>
      )}

      {(pulse.complaint_count ?? 0) > 0 && (
        <div className="mt-3 rounded-xl border border-red-100 bg-red-50/90 px-3 py-2">
          <p className="text-xs text-red-800">
            {pulse.complaint_count} complaint{pulse.complaint_count > 1 ? 's' : ''} on this day — follow up in
            Complaints
          </p>
        </div>
      )}

      {canAnalytics && (
        <Link to="/analytics" className="mt-4 inline-block">
          <Button variant="secondary" size="sm">
            View Analytics
          </Button>
        </Link>
      )}
    </div>
  );
}
