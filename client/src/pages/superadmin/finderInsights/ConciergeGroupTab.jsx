// client/src/pages/superadmin/finderInsights/ConciergeGroupTab.jsx
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';

function FunnelCard({ title, steps }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
      <h3 className="mb-3 text-sm font-semibold text-gray-700">{title}</h3>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={steps}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="label" /><YAxis allowDecimals={false} />
            <Tooltip />
            <Bar dataKey="count" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export default function ConciergeGroupTab({ data }) {
  const c = (data && data.concierge) || {};
  const g = (data && data.group) || {};
  const concierge = [
    { label: 'Opened', count: c.opened || 0 }, { label: 'Message', count: c.message || 0 },
    { label: 'Pick', count: c.pick || 0 }, { label: 'Reject', count: c.reject || 0 },
  ];
  const group = [
    { label: 'Start', count: g.start || 0 }, { label: 'Created', count: g.created || 0 },
    { label: 'Joined', count: g.joined || 0 }, { label: 'Voted', count: g.voted || 0 },
    { label: 'Decided', count: g.decided || 0 }, { label: 'Solved', count: g.solved || 0 },
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <FunnelCard title="Concierge funnel" steps={concierge} />
      <FunnelCard title="Group decision funnel" steps={group} />
    </div>
  );
}
