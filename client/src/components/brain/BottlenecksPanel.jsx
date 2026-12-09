function RefreshIcon({ className }) {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.992 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182M20.015 4.356v4.992" />
    </svg>
  );
}

const impactColors = {
  high: 'bg-red-100 text-red-700',
  medium: 'bg-yellow-100 text-yellow-700',
  low: 'bg-green-100 text-green-700',
};

function getImpactLevel(item) {
  if (item.delay_impact) return String(item.delay_impact).toLowerCase();
  if (item.impact) return String(item.impact).toLowerCase();
  if (item.avg_prep_time_min > 20) return 'high';
  if (item.avg_prep_time_min > 12) return 'medium';
  return 'low';
}

export default function BottlenecksPanel({ data, refetch }) {
  const items = Array.isArray(data)
    ? data
    : data?.bottlenecks ?? data?.items ?? [];

  if (!items.length) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm text-gray-400">
          No bottlenecks detected — your kitchen is running smoothly
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700">
          Kitchen Bottlenecks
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

      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((item, idx) => {
          const impact = getImpactLevel(item);
          const colorCls = impactColors[impact] || impactColors.medium;

          return (
            <div
              key={item.item_name || idx}
              className="bg-white rounded-lg border border-gray-200 p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-gray-900 text-sm">
                  {item.item_name || item.name || 'Unknown Item'}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium capitalize ${colorCls}`}
                >
                  {impact}
                </span>
              </div>

              <div className="flex items-center gap-4 text-xs text-gray-500">
                {item.avg_prep_time_min != null && (
                  <span>
                    Avg prep:{' '}
                    <span className="font-medium text-gray-700">
                      {item.avg_prep_time_min} min
                    </span>
                  </span>
                )}
                {item.order_count != null && (
                  <span>
                    Orders:{' '}
                    <span className="font-medium text-gray-700">
                      {item.order_count}
                    </span>
                  </span>
                )}
              </div>

              {(item.suggestion || item.recommendation) && (
                <p className="text-xs text-gray-600 leading-relaxed border-t border-gray-100 pt-2">
                  {item.suggestion || item.recommendation}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
