import Card from '../../../components/ui/Card.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const Stat = ({ label, value }) => (
  <div><div className="text-[12px] text-gray-500">{label}</div><div className="text-lg font-black tabular-nums text-gray-900">{value}</div></div>
);

export default function CustomersSection({ segments, upsellStats }) {
  return (
    <>
      {segments && (
        <Card className="mb-3">
          <h2 className="mb-3 text-[15px] font-black text-gray-900">Who's coming in</h2>
          <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Total" value={segments.totalCustomers ?? 0} />
            <Stat label="New" value={segments.newCustomers ?? 0} />
            <Stat label="Returning" value={segments.returningCustomers ?? 0} />
            <Stat label="Repeat rate" value={segments.repeatRate != null ? `${(segments.repeatRate * 100).toFixed(0)}%` : '—'} />
          </div>
          {segments.topCustomers?.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500">
                    <th className="pb-2 pr-4 font-semibold">Top customer</th>
                    <th className="pb-2 pr-4 text-right font-semibold">Orders</th>
                    <th className="pb-2 pr-4 text-right font-semibold">Spent</th>
                  </tr>
                </thead>
                <tbody>
                  {segments.topCustomers.map((c) => (
                    <tr key={c._id} className="border-b border-gray-100">
                      <td className="py-2 pr-4 text-gray-900">{c.name || '—'}</td>
                      <td className="py-2 pr-4 text-right tabular-nums text-gray-700">{c.orderCount ?? 0}</td>
                      <td className="py-2 pr-4 text-right tabular-nums text-gray-700">{money(c.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {upsellStats && (
        <Card className="mb-3">
          <h2 className="mb-1 text-[15px] font-black text-gray-900">Upsell performance</h2>
          <p className="mb-3 text-[13px] text-gray-500">Suggestions shown → accepted → extra revenue.</p>
          <div className="mb-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Shown" value={upsellStats.shown ?? 0} />
            <Stat label="Accepted" value={upsellStats.accepted ?? 0} />
            <Stat label="Rate" value={upsellStats.acceptanceRate != null ? `${upsellStats.acceptanceRate}%` : '—'} />
            <Stat label="Extra ₹" value={money(upsellStats.upsellRevenue)} />
          </div>
          {upsellStats.aovLift != null && upsellStats.aovLift !== 0 && (
            <p className="mb-3 text-[13px] text-gray-600">Bill lift (orders with upsell vs without): <strong>{upsellStats.aovLift > 0 ? '+' : ''}{upsellStats.aovLift}%</strong></p>
          )}
          {upsellStats.topPairings?.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500">
                    <th className="pb-2 pr-4 font-semibold">When added</th>
                    <th className="pb-2 pr-4 font-semibold">Suggested</th>
                    <th className="pb-2 pr-4 text-right font-semibold">Accepted</th>
                  </tr>
                </thead>
                <tbody>
                  {upsellStats.topPairings.map((row, i) => (
                    <tr key={i} className="border-b border-gray-100">
                      <td className="py-2 pr-4 text-gray-700">{row.triggerItemName || '—'}</td>
                      <td className="py-2 pr-4 text-gray-700">{row.suggestedItemName || '—'}</td>
                      <td className="py-2 pr-4 text-right tabular-nums text-gray-700">{row.count ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
