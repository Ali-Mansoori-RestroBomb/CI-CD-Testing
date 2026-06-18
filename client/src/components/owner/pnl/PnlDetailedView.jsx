// client/src/components/owner/pnl/PnlDetailedView.jsx
const rupee = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const pctStr = (v) => (v == null ? '—' : `${v}%`);

function Row({ label, amount, prev, delta, bold }) {
  return (
    <div className={`grid grid-cols-3 gap-2 py-1.5 text-sm ${bold ? 'font-semibold text-gray-900 border-t border-gray-200' : 'text-gray-700'}`}>
      <span>{label}</span>
      <span className="text-right">{rupee(amount)}</span>
      <span className="text-right text-gray-500">
        {prev == null ? '' : rupee(prev)}
        {delta != null && prev != null && (
          <span className={`ml-2 ${delta >= 0 ? 'text-green-600' : 'text-red-600'}`}>
            {delta >= 0 ? '▲' : '▼'}{prev ? Math.abs(Math.round((delta / Math.abs(prev)) * 100)) : 0}%
          </span>
        )}
      </span>
    </div>
  );
}

export default function PnlDetailedView({ report }) {
  const c = report.current;
  const p = report.previous;
  const d = report.deltas;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2 text-xs text-gray-500 font-medium">
        <span>Line</span><span className="text-right">This period</span><span className="text-right">Previous</span>
      </div>
      <div>
        <Row label="Net Sales" amount={c.netSales} prev={p?.netSales} delta={d?.netSales} bold />
        <Row label="  Dine-in" amount={c.revenueByChannel.dine_in} prev={p?.revenueByChannel?.dine_in} />
        <Row label="  Counter" amount={c.revenueByChannel.counter} prev={p?.revenueByChannel?.counter} />
        <Row label="  Delivery" amount={c.revenueByChannel.delivery} prev={p?.revenueByChannel?.delivery} />
        <Row label="  Aggregator" amount={c.revenueByChannel.aggregator} prev={p?.revenueByChannel?.aggregator} />
        <Row label="COGS / Food Cost" amount={c.cogs} prev={p?.cogs} delta={d?.cogs} />
        <Row label="Gross Profit" amount={c.grossProfit} prev={p?.grossProfit} delta={d?.grossProfit} bold />
        <Row label="Labour" amount={c.labour} prev={p?.labour} delta={d?.labour} />
        <Row label="Prime Cost (COGS + Labour)" amount={c.primeCost} prev={p?.primeCost} delta={d?.primeCost} bold />
        <Row label="Operating Expenses" amount={c.operating} prev={p?.operating} delta={d?.operating} />
        <Row label="Net Profit / (Loss)" amount={c.netProfit} prev={p?.netProfit} delta={d?.netProfit} bold />
      </div>
      <div className="flex flex-wrap gap-3">
        {[['Food cost', c.ratios.foodCostPct], ['Labour', c.ratios.labourPct], ['Prime %', c.ratios.primeCostPct], ['Gross', c.ratios.grossPct], ['Net', c.ratios.netPct]].map(([label, v]) => (
          <div key={label} className="rounded-lg border border-gray-200 px-3 py-2 text-center min-w-[90px]">
            <div className="text-xs text-gray-500">{label}</div>
            <div className="text-lg font-bold text-gray-900">{pctStr(v)}</div>
          </div>
        ))}
      </div>
      {c.recipeCogs && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm">
          <div className="font-semibold text-amber-800">Food-cost check (inventory)</div>
          <div className="text-amber-700">
            Theoretical {rupee(c.recipeCogs.theoretical)} vs Purchases {rupee(c.cogs)} → variance {rupee(c.recipeCogs.variance)}
          </div>
          <div className="text-xs text-amber-600 mt-1">Theoretical food cost uses current ingredient prices.</div>
        </div>
      )}
    </div>
  );
}
