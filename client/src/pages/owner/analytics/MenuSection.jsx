import Card from '../../../components/ui/Card.jsx';
import Badge from '../../../components/ui/Badge.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function MenuSection({ dishes = [], profitability = [], sizeBreakdown = [], isCafe = false }) {
  const makers = [...profitability].sort((a, b) => (b.profit ?? 0) - (a.profit ?? 0)).slice(0, 5);
  return (
    <>
      {makers.length > 0 && (
        <Card className="mb-3">
          <h2 className="text-[15px] font-black text-gray-900">Your money-makers</h2>
          <p className="mb-3 text-[13px] text-gray-500">Most profit — keep them stocked &amp; visible.</p>
          {makers.map((row, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-gray-100 py-2 last:border-0 text-sm">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-indigo-50 text-[12px] font-black text-indigo-700">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate font-semibold text-gray-900">{row.name}</span>
              <span className="shrink-0 tabular-nums font-bold text-emerald-600">{money(row.profit)}</span>
            </div>
          ))}
        </Card>
      )}

      {dishes.length > 0 && (
        <Card className="mb-3">
          <h2 className="mb-3 text-[15px] font-black text-gray-900">All dishes</h2>
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-gray-500">
                  <th className="px-4 py-3 font-semibold">Dish</th>
                  <th className="px-4 py-3 text-right font-semibold">Qty</th>
                  <th className="px-4 py-3 text-right font-semibold">Revenue</th>
                  <th className="px-4 py-3 font-semibold">Labels</th>
                </tr>
              </thead>
              <tbody>
                {dishes.map((row, i) => (
                  <tr key={i} className={`border-b border-gray-100 ${i % 2 === 1 ? 'bg-gray-50/50' : ''}`}>
                    <td className="px-4 py-3 font-medium text-gray-900">{row.name}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-700">{row.quantity}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-700">{money(row.revenue)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {(row.labels || []).map((label) => <Badge key={label} variant="neutral">{label}</Badge>)}
                        {(row.labels || []).length === 0 && <span className="text-gray-400">—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {profitability.length > 0 && (
        <Card className="mb-3">
          <h2 className="mb-3 text-[15px] font-black text-gray-900">Profitability</h2>
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-gray-500">
                  <th className="px-4 py-3 font-semibold">Dish</th>
                  <th className="px-4 py-3 text-right font-semibold">Qty</th>
                  <th className="px-4 py-3 text-right font-semibold">Revenue</th>
                  <th className="px-4 py-3 text-right font-semibold">Cost</th>
                  <th className="px-4 py-3 text-right font-semibold">Profit</th>
                  <th className="px-4 py-3 font-semibold">Margin</th>
                </tr>
              </thead>
              <tbody>
                {profitability.slice(0, 30).map((row, i) => (
                  <tr key={i} className={`border-b border-gray-100 ${i % 2 === 1 ? 'bg-gray-50/50' : ''}`}>
                    <td className="px-4 py-3 font-medium text-gray-900">{row.name}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-700">{row.totalQty}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-700">{money(row.totalRevenue)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-700">{money(row.totalCost)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums font-semibold ${row.profit < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{money(row.profit)}</td>
                    <td className="px-4 py-3"><Badge variant={row.marginPct >= 60 ? 'success' : row.marginPct >= 30 ? 'warning' : 'danger'}>{row.marginPct}%</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {isCafe && sizeBreakdown.length > 0 && (
        <Card className="mb-3">
          <h2 className="text-[15px] font-black text-gray-900">Size / variant mix</h2>
          <p className="mb-3 text-[13px] text-gray-500">Which size sells most, per item.</p>
          <div className="space-y-2">
            {sizeBreakdown.slice(0, 20).map((row, idx) => (
              <div key={idx} className="flex justify-between gap-3 border-b border-gray-100 py-1.5 text-[13px] last:border-0">
                <span className="font-medium text-gray-900">{row.name}</span>
                <span className="text-gray-600">{row.variants?.map((v) => `${v.label} ${v.pct}%`).join(' · ') || '—'}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}
