// client/src/pages/superadmin/finderInsights/OverviewTab.jsx
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';
import { num, secsToMin, funnelStages } from './format.js';

function Metric({ label, value }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-gray-900">{value}</div>
    </div>
  );
}

export default function OverviewTab({ data }) {
  const d = data || {};
  const stages = funnelStages(d.funnel);
  const cards = [
    ['DAU', num(d.dau)], ['WAU', num(d.wau)], ['MAU', num(d.mau)],
    ['Total users', num(d.total_users)], ['Returning users', num(d.returning_users)],
    ['Sessions', num(d.sessions)], ['Avg session', secsToMin(d.avg_session_seconds)],
    ['Searches / session', (d.avg_searches_per_session || 0).toFixed(1)],
  ];
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map(([label, value]) => <Metric key={label} label={label} value={value} />)}
      </div>
      <div className="mt-5 rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <h3 className="mb-3 text-sm font-semibold text-gray-700">Funnel (search → viewed → I'm going → went)</h3>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={stages}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="label" /><YAxis allowDecimals={false} />
              <Tooltip />
              <Bar dataKey="count" fill="#f97316" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
