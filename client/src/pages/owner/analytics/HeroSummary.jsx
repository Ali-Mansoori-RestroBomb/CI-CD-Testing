import { deltaPct } from './delta.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

/** Plain-language headline + a green/amber/red tag driven by the revenue delta. */
export default function HeroSummary({ overview, periodLabel = 'this month', comparisonLabel = 'last month' }) {
  const rev = Number(overview?.totalRevenue) || 0;
  const prev = Number(overview?.comparison?.totalRevenue) || 0;
  const { pct, dir } = deltaPct(rev, prev);
  const diff = Math.abs(rev - prev);
  const tag = dir === 'up' ? 'bg-emerald-100 text-emerald-800' : dir === 'down' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-700';
  const glyph = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■';
  return (
    <div className="mb-4 rounded-2xl border border-gray-200 bg-gradient-to-br from-indigo-50 to-emerald-50 p-5">
      <div className="text-2xl font-black leading-tight tracking-tight text-gray-900">
        You earned <span className="tabular-nums">{money(rev)}</span> {periodLabel}
      </div>
      {pct != null && (
        <div className="mt-1.5 text-[15px] text-gray-700">
          That's <b className="tabular-nums">{money(diff)} {dir === 'up' ? 'more' : 'less'}</b> than {comparisonLabel} — from{' '}
          <b className="tabular-nums">{(overview?.orderCount ?? 0).toLocaleString('en-IN')} orders</b>.
        </div>
      )}
      {pct != null && (
        <span className={`mt-3 inline-block rounded-full px-3 py-1 text-[13px] font-bold tabular-nums ${tag}`}>
          <span aria-hidden="true">{glyph}</span> {Math.abs(pct)}% vs {comparisonLabel}
        </span>
      )}
    </div>
  );
}
