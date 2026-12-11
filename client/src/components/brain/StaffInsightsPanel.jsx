function RefreshIcon({ className }) {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.992 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182M20.015 4.356v4.992" />
    </svg>
  );
}

function TrendArrow({ trend }) {
  if (!trend) return null;
  const t = String(trend).toLowerCase();
  if (t === 'up' || t === 'improving') {
    return <span className="text-green-600 text-xs font-medium">&#9650; Up</span>;
  }
  if (t === 'down' || t === 'declining') {
    return <span className="text-red-600 text-xs font-medium">&#9660; Down</span>;
  }
  return <span className="text-gray-400 text-xs font-medium">&#8212; Stable</span>;
}

export default function StaffInsightsPanel({ data, refetch }) {
  const items = Array.isArray(data)
    ? data
    : data?.insights ?? data?.staff ?? data?.items ?? [];

  if (!items.length) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm text-gray-400">
          No staff insights available yet — need more order data
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700">Staff Insights</h3>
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
              <th className="px-4 py-3">Staff</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Metric</th>
              <th className="px-4 py-3">Value</th>
              <th className="px-4 py-3">Trend</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {items.map((row, idx) => (
              <tr key={row.staff_name || idx} className="even:bg-gray-50">
                <td className="px-4 py-3 font-medium text-gray-900">
                  {row.staff_name || row.name || '—'}
                </td>
                <td className="px-4 py-3 text-gray-600 capitalize">
                  {row.role || '—'}
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {row.metric || row.key_metric || '—'}
                </td>
                <td className="px-4 py-3 text-gray-900 font-medium">
                  {row.value ?? row.metric_value ?? '—'}
                </td>
                <td className="px-4 py-3">
                  <TrendArrow trend={row.trend} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Suggestion cards below the table */}
      {items.some((r) => r.suggestion || r.recommendation) && (
        <div className="space-y-2">
          {items
            .filter((r) => r.suggestion || r.recommendation)
            .map((r, idx) => (
              <div
                key={idx}
                className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-xs text-orange-800 leading-relaxed"
              >
                <span className="font-semibold">
                  {r.staff_name || r.name}:
                </span>{' '}
                {r.suggestion || r.recommendation}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
