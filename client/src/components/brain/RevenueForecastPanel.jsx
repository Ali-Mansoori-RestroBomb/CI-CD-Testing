import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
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

function formatDateLabel(dateStr) {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  } catch {
    return String(dateStr);
  }
}

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 shadow-sm text-xs">
      <p className="font-medium text-gray-700">{formatDateLabel(label)}</p>
      <p className="text-orange-600">
        Predicted: {formatCurrency(payload[0]?.value)}
      </p>
    </div>
  );
}

export default function RevenueForecastPanel({ data, refetch }) {
  const items = Array.isArray(data)
    ? data
    : data?.forecast ?? data?.predictions ?? data?.items ?? [];

  if (!items.length) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm text-gray-400">
          Not enough historical data for forecasting
        </p>
      </div>
    );
  }

  // Normalize chart data
  const chartData = items.map((row) => ({
    date: row.date || row.day || row.label || '',
    revenue: Number(row.predicted_revenue ?? row.revenue ?? row.value ?? 0),
    confidence: row.confidence,
  }));

  // Summary stats
  const totalPredicted = chartData.reduce((s, r) => s + r.revenue, 0);
  const avgDaily =
    chartData.length > 0 ? Math.round(totalPredicted / chartData.length) : 0;
  const first = chartData[0]?.revenue || 0;
  const last = chartData[chartData.length - 1]?.revenue || 0;
  const trendPct =
    first > 0 ? Math.round(((last - first) / first) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700">
          Revenue Forecast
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

      <div className="bg-white rounded-lg border border-gray-200 p-4">
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
            <XAxis
              dataKey="date"
              tickFormatter={formatDateLabel}
              tick={{ fontSize: 11, fill: '#6b7280' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`}
              tick={{ fontSize: 11, fill: '#6b7280' }}
              axisLine={false}
              tickLine={false}
              width={52}
            />
            <Tooltip content={<CustomTooltip />} cursor={{ fill: '#f3f4f6' }} />
            <Bar dataKey="revenue" fill="#f97316" radius={[4, 4, 0, 0]} maxBarSize={40} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Summary stats */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white rounded-lg border border-gray-200 p-3 text-center">
          <p className="text-xs text-gray-500">Total Predicted</p>
          <p className="text-sm font-semibold text-gray-900">
            {formatCurrency(totalPredicted)}
          </p>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-3 text-center">
          <p className="text-xs text-gray-500">Avg Daily</p>
          <p className="text-sm font-semibold text-gray-900">
            {formatCurrency(avgDaily)}
          </p>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-3 text-center">
          <p className="text-xs text-gray-500">Trend</p>
          <p
            className={`text-sm font-semibold ${
              trendPct > 0
                ? 'text-green-600'
                : trendPct < 0
                ? 'text-red-600'
                : 'text-gray-600'
            }`}
          >
            {trendPct > 0 ? '+' : ''}
            {trendPct}%
          </p>
        </div>
      </div>
    </div>
  );
}
