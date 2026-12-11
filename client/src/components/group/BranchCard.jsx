const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

function TrendArrow({ trendPct }) {
  if (trendPct === null || trendPct === undefined) return null;
  const up = trendPct >= 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${up ? 'text-green-600' : 'text-red-600'}`}>
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        className={up ? '' : 'rotate-180'}
        aria-hidden="true"
      >
        <path d="M6 2L6 10M6 2L2.5 5.5M6 2L9.5 5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {Math.abs(trendPct)}%
    </span>
  );
}

export default function BranchCard({ branch, onOpen }) {
  const { name, city, sales, orders, trendPct, live, access } = branch;

  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-2 w-2 rounded-full ${live ? 'bg-green-500' : 'bg-gray-300'}`}
              aria-label={live ? 'Live' : 'Offline'}
              title={live ? 'Live' : 'Offline'}
            />
            <h3 className="text-sm font-bold text-gray-900">{name}</h3>
          </div>
          {city ? <p className="mt-0.5 text-xs text-gray-500">{city}</p> : null}
        </div>
        {access === 'view' ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">View only</span>
        ) : null}
      </div>

      <div className="flex items-end justify-between">
        <div>
          <p className="text-lg font-bold text-gray-900">{money(sales)}</p>
          <p className="text-xs text-gray-500">{orders} orders</p>
        </div>
        <TrendArrow trendPct={trendPct} />
      </div>

      <button
        type="button"
        onClick={onOpen}
        className="mt-1 rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"
      >
        Open
      </button>
    </div>
  );
}
