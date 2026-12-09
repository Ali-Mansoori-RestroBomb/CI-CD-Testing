import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Card from '../../../components/ui/Card.jsx';
import TrendChart from './TrendChart.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const SLOT_LABELS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', late_night: 'Late night' };

export default function SalesOrders({ overview, granularity }) {
  if (!overview) return null;
  const slots = (overview.revenueByTimeSlot || []).filter((s) => s.revenue > 0);
  const maxSlot = Math.max(1, ...slots.map((s) => s.revenue));
  const single = granularity === 'day';
  return (
    <>
      <Card className="mb-3">
        <h2 className="mb-1 text-[15px] font-black text-gray-900">Revenue{single ? ', hour by hour' : ', day by day'}</h2>
        <TrendChart overview={overview} granularity={granularity} />
      </Card>

      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        {!single && overview.orderVolumeByDay?.length > 0 && (
          <Card>
            <h2 className="mb-2 text-[15px] font-black text-gray-900">Orders by day</h2>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview.orderVolumeByDay} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0f2" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} interval="preserveStartEnd" tickLine={false} axisLine={{ stroke: '#e5e7eb' }} />
                  <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} width={28} />
                  <Tooltip formatter={(v) => [v, 'Orders']} />
                  <Bar dataKey="count" fill="#818cf8" name="Orders" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        )}

        {slots.length > 0 && (
          <Card>
            <h2 className="mb-3 text-[15px] font-black text-gray-900">Busiest time</h2>
            <div className="space-y-2.5">
              {slots.map((s) => (
                <div key={s.slot}>
                  <div className="mb-1 flex justify-between text-[13px]">
                    <span className="font-medium text-gray-700">{SLOT_LABELS[s.slot] ?? s.slot}</span>
                    <span className="tabular-nums font-semibold text-gray-900">{money(s.revenue)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                    <div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.round((s.revenue / maxSlot) * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      {overview.revenueByTable?.length > 0 && (
        <Card className="mb-3">
          <h2 className="mb-3 text-[15px] font-black text-gray-900">Revenue by table</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-gray-500">
                  <th className="pb-2 pr-4 font-semibold">Table</th>
                  <th className="pb-2 pr-4 text-right font-semibold">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {overview.revenueByTable.map((row) => (
                  <tr key={row.tableId} className="border-b border-gray-100">
                    <td className="py-2 pr-4 text-gray-700">{row.tableNumber}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-gray-900">{money(row.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
