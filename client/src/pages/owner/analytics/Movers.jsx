/**
 * "Selling well" / "Needs a look" cards.
 * mode 'change' → ▲/▼ pct vs comparison; mode 'count' → "N sold" for a single day.
 */
export default function Movers({ movers }) {
  if (!movers || (!movers.up?.length && !movers.down?.length)) return null;
  const isChange = movers.mode === 'change';
  const upTitle = isChange ? 'Selling well' : 'Selling well today';
  const downTitle = isChange ? 'Needs a look' : 'Quiet today';
  const val = (x) => (isChange ? `${x.pct > 0 ? '▲' : '▼'} ${Math.abs(x.pct)}%` : `${x.qty} sold`);

  const Panel = ({ title, rows, tone }) => (
    <div className={`rounded-2xl border p-4 ${tone === 'up' ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
      <h3 className={`mb-2 text-[14px] font-black ${tone === 'up' ? 'text-emerald-800' : 'text-amber-800'}`}>{title}</h3>
      {(rows || []).length === 0 ? (
        <p className="text-[12px] text-gray-400">Nothing notable.</p>
      ) : (
        (rows || []).map((x, i) => (
          <div key={i} className="flex items-center justify-between gap-3 border-b border-black/5 py-1.5 text-[13px] text-gray-700 last:border-0">
            <span className="min-w-0 truncate font-medium">{x.name}</span>
            <b className={`shrink-0 tabular-nums ${tone === 'up' ? 'text-emerald-600' : 'text-red-600'}`}>{val(x)}</b>
          </div>
        ))
      )}
    </div>
  );

  return (
    <div className="mb-4 grid grid-cols-2 gap-3">
      <Panel title={upTitle} rows={movers.up} tone="up" />
      <Panel title={downTitle} rows={movers.down} tone="down" />
    </div>
  );
}
