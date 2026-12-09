/**
 * AC vs Non-AC seating performance (#1, Bestie Toastie).
 *
 * The owner's stated use is staffing and pricing the two sections separately, so
 * this leads with share of revenue and average bill rather than raw totals —
 * those are the numbers that actually differ between a cooled room people linger
 * in and an open one they do not.
 *
 * Renders nothing when the outlet has no AC tables: a single "Non-AC 100%" row
 * is noise on every store that does not have two zones.
 */
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const BAR = { ac: 'bg-sky-500', non_ac: 'bg-emerald-500', unzoned: 'bg-slate-400' };

export default function ZoneSection({ zones }) {
  if (!zones?.hasAcZone) return null;

  const rows = (zones.byZone || []).filter((z) => z.orders > 0 || z.revenue > 0);
  if (!rows.length) return null;

  return (
    <div className="space-y-3">
      {rows.map((z) => (
        <div key={z.zone} className="rounded-xl border border-gray-200 bg-white p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-gray-800">{z.label}</span>
            <span className="text-lg font-black tabular-nums text-gray-900">{inr(z.revenue)}</span>
          </div>

          {/* Share of revenue — the comparison the owner is actually making. */}
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
            <div
              className={`h-full rounded-full ${BAR[z.zone] || 'bg-slate-400'}`}
              style={{ width: `${Math.min(100, Math.max(0, z.sharePct))}%` }}
            />
          </div>

          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
            <span><span className="font-semibold text-gray-700 tabular-nums">{z.sharePct}%</span> of revenue</span>
            <span><span className="font-semibold text-gray-700 tabular-nums">{z.orders}</span> bills</span>
            <span>avg <span className="font-semibold text-gray-700 tabular-nums">{inr(z.avgBill)}</span></span>
            {zones.coversTracked && (
              <span><span className="font-semibold text-gray-700 tabular-nums">{z.covers}</span> covers</span>
            )}
          </div>
        </div>
      ))}

      {!zones.coversTracked && (
        <p className="text-xs text-gray-500">
          Covers are not shown because guest counts are not recorded when a table is seated.
        </p>
      )}
      <p className="text-xs text-gray-500">
        Counter, takeaway and delivery orders have no table, so they are listed
        separately rather than counted as Non-AC.
      </p>
    </div>
  );
}
