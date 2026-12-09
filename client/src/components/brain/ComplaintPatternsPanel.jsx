function RefreshIcon({ className }) {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.992 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182M20.015 4.356v4.992" />
    </svg>
  );
}

const categoryColors = {
  food_quality: 'bg-red-100 text-red-700',
  service: 'bg-blue-100 text-blue-700',
  hygiene: 'bg-purple-100 text-purple-700',
  wait_time: 'bg-yellow-100 text-yellow-700',
  pricing: 'bg-green-100 text-green-700',
  ambience: 'bg-indigo-100 text-indigo-700',
  delivery: 'bg-orange-100 text-orange-700',
};

const defaultBadge = 'bg-gray-100 text-gray-700';

function formatCategory(cat) {
  if (!cat) return 'Other';
  return String(cat).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function TrendIndicator({ trend }) {
  if (!trend) return null;
  const t = String(trend).toLowerCase();
  if (t === 'up' || t === 'increasing') {
    return <span className="text-red-600 text-xs font-medium">&#9650; Rising</span>;
  }
  if (t === 'down' || t === 'decreasing') {
    return <span className="text-green-600 text-xs font-medium">&#9660; Declining</span>;
  }
  return <span className="text-gray-400 text-xs">Stable</span>;
}

export default function ComplaintPatternsPanel({ data, refetch }) {
  const items = Array.isArray(data)
    ? data
    : data?.patterns ?? data?.complaints ?? data?.items ?? [];

  if (!items.length) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm text-gray-400">No complaint patterns detected</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700">
          Complaint Patterns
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
          const cat = (item.category || '').toLowerCase();
          const badgeCls = categoryColors[cat] || defaultBadge;

          return (
            <div
              key={item.category || idx}
              className="bg-white rounded-lg border border-gray-200 p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${badgeCls}`}
                >
                  {formatCategory(item.category)}
                </span>
                <TrendIndicator trend={item.trend} />
              </div>

              <div className="flex items-center gap-3 text-xs text-gray-500">
                {item.count != null && (
                  <span>
                    Count:{' '}
                    <span className="font-medium text-gray-700">
                      {item.count}
                    </span>
                  </span>
                )}
                {item.percentage != null && (
                  <span>
                    Share:{' '}
                    <span className="font-medium text-gray-700">
                      {item.percentage}%
                    </span>
                  </span>
                )}
              </div>

              {/* Example complaints */}
              {item.examples && Array.isArray(item.examples) && item.examples.length > 0 && (
                <div className="border-t border-gray-100 pt-2 space-y-1">
                  {item.examples.slice(0, 2).map((ex, i) => (
                    <p key={i} className="text-xs text-gray-500 italic truncate">
                      &ldquo;{typeof ex === 'string' ? ex : ex.text || ex.message}&rdquo;
                    </p>
                  ))}
                </div>
              )}

              {(item.suggestion || item.recommendation) && (
                <p className="text-xs text-orange-700 bg-orange-50 rounded p-2 leading-relaxed">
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
