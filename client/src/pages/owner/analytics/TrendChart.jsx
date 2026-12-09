import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';

const hourLabel = (h) => { const ap = h < 12 ? 'AM' : 'PM'; const hr = h % 12 === 0 ? 12 : h % 12; return `${hr} ${ap}`; };

/** Area trend. granularity 'day' → hour-by-hour (overview.hourly); else day-by-day (overview.daily). */
export default function TrendChart({ overview, granularity }) {
  const single = granularity === 'day';
  const data = single
    ? (overview?.hourly || []).map((h) => ({ x: hourLabel(h.hour), revenue: h.revenue }))
    : (overview?.daily || []).map((d) => ({ x: d.date, revenue: d.revenue }));
  if (data.length === 0) return <p className="py-8 text-center text-sm text-gray-400">No sales in this period yet.</p>;
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="analyticsRev" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity={0.25} />
              <stop offset="100%" stopColor="#4f46e5" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0f2" />
          <XAxis dataKey="x" tick={{ fontSize: 11 }} interval="preserveStartEnd" tickLine={false} axisLine={{ stroke: '#e5e7eb' }} />
          <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`} tickLine={false} axisLine={false} width={44} />
          <Tooltip formatter={(v) => [`₹${Number(v).toLocaleString('en-IN')}`, 'Revenue']} labelStyle={{ fontWeight: 700 }} />
          <Area type="monotone" dataKey="revenue" stroke="#4f46e5" strokeWidth={2.5} fill="url(#analyticsRev)" name="Revenue" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
