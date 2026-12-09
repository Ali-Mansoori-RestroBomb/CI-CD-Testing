function RefreshIcon({ className }) {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.992 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182M20.015 4.356v4.992" />
    </svg>
  );
}

function formatCurrency(val) {
  if (val == null) return '—';
  return `₹${Number(val).toLocaleString('en-IN')}`;
}

function PriceDiff({ current, suggested }) {
  if (current == null || suggested == null) return <span>—</span>;
  const curr = Number(current);
  const sugg = Number(suggested);
  if (sugg > curr) {
    return <span className="text-green-600 font-medium">{formatCurrency(sugg)}</span>;
  }
  if (sugg < curr) {
    return <span className="text-red-600 font-medium">{formatCurrency(sugg)}</span>;
  }
  return <span className="text-gray-700">{formatCurrency(sugg)}</span>;
}

export default function PricingSuggestionsPanel({ data, refetch }) {
  const items = Array.isArray(data)
    ? data
    : data?.suggestions ?? data?.pricing ?? data?.items ?? [];

  if (!items.length) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm text-gray-400">
          No pricing suggestions at this time
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700">
          Pricing Suggestions
        </h3>
        {refetch && (
          <button
            type="button"
            onClick={refetch}
            className="rounded p-1 text-gray-400 hover:text-orange-500 transition"
          >
            <RefreshIcon className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-gray-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">
              <th className="px-4 py-3">Item</th>
              <th className="px-4 py-3">Current</th>
              <th className="px-4 py-3">Suggested</th>
              <th className="px-4 py-3">Impact</th>
              <th className="px-4 py-3 hidden sm:table-cell">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {items.map((row, idx) => (
              <tr key={row.item_name || idx} className="even:bg-gray-50">
                <td className="px-4 py-3 font-medium text-gray-900">
                  {row.item_name || row.name || '—'}
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {formatCurrency(row.current_price ?? row.price)}
                </td>
                <td className="px-4 py-3">
                  <PriceDiff
                    current={row.current_price ?? row.price}
                    suggested={row.suggested_price ?? row.new_price}
                  />
                </td>
                <td className="px-4 py-3 text-xs text-gray-600">
                  {row.potential_revenue_impact != null
                    ? formatCurrency(row.potential_revenue_impact)
                    : row.impact ?? '—'}
                </td>
                <td className="px-4 py-3 text-xs text-gray-500 max-w-xs truncate hidden sm:table-cell">
                  {row.reason || row.suggestion || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Reason cards for mobile (hidden on sm+) */}
      <div className="space-y-2 sm:hidden">
        {items
          .filter((r) => r.reason || r.suggestion)
          .map((r, idx) => (
            <div
              key={idx}
              className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-xs text-orange-800 leading-relaxed"
            >
              <span className="font-semibold">{r.item_name || r.name}:</span>{' '}
              {r.reason || r.suggestion}
            </div>
          ))}
      </div>
    </div>
  );
}
