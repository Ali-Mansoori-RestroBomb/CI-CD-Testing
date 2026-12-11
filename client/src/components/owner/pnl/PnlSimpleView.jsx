// client/src/components/owner/pnl/PnlSimpleView.jsx
import { MoneyInIcon, MoneyOutIcon, StockIcon, StaffIcon, RentIcon, OtherCostIcon, ArrowUpIcon, ArrowDownIcon } from './PnlIcons.jsx';

const rupee = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

function Trend({ delta }) {
  if (delta == null || delta === 0) return null;
  const up = delta > 0;
  const Icon = up ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span className={`inline-flex items-center gap-1 text-xs ${up ? 'text-green-600' : 'text-red-600'}`}>
      <Icon className="w-4 h-4" />{up ? 'more than last period' : 'less than last period'}
    </span>
  );
}

export default function PnlSimpleView({ report }) {
  const c = report.current;
  const d = report.deltas;
  const moneyOut = c.cogs + c.labour + c.operating;
  const profit = c.netProfit >= 0;
  const rows = [
    { key: 'cogs', label: 'Stock / raw material', amount: c.cogs, Icon: StockIcon, delta: d?.cogs },
    { key: 'labour', label: 'Staff pay', amount: c.labour, Icon: StaffIcon, delta: d?.labour },
    { key: 'operating', label: 'Rent & bills', amount: c.operating, Icon: RentIcon, delta: d?.operating },
  ];
  const maxRow = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-green-50 p-5 flex items-center gap-4">
        <MoneyInIcon className="w-10 h-10 text-green-600" />
        <div>
          <div className="text-sm text-gray-600">Money in</div>
          <div className="text-3xl font-extrabold tabular-nums tracking-tight text-gray-900 max-md:text-2xl">{rupee(c.netSales)}</div>
          <Trend delta={d?.netSales} />
        </div>
      </div>
      <div className="rounded-2xl bg-red-50 p-5 flex items-center gap-4">
        <MoneyOutIcon className="w-10 h-10 text-red-600" />
        <div>
          <div className="text-sm text-gray-600">Money out</div>
          <div className="text-3xl font-extrabold tabular-nums tracking-tight text-gray-900 max-md:text-2xl">{rupee(moneyOut)}</div>
        </div>
      </div>
      <div className={`rounded-2xl p-6 text-center ${profit ? 'bg-green-600' : 'bg-red-600'}`}>
        <div className="text-white/90 text-base font-medium">{profit ? 'You kept' : 'Short by'}</div>
        <div className="text-5xl font-black tabular-nums tracking-tight text-white max-md:text-4xl">{rupee(Math.abs(c.netProfit))}</div>
        <div className="mt-1 flex justify-center">{profit ? <ArrowUpIcon className="w-7 h-7 text-white" /> : <ArrowDownIcon className="w-7 h-7 text-white" />}</div>
      </div>
      <div>
        <div className="text-sm font-semibold text-gray-700 mb-2">Where the money went</div>
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.key} className="flex items-center gap-3">
              <r.Icon className="w-6 h-6 text-gray-500 shrink-0" />
              <div className="flex-1">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-800">{r.label}</span>
                  <span className="font-semibold text-gray-900">{rupee(r.amount)}</span>
                </div>
                <div className="h-2 bg-gray-100 rounded mt-1">
                  <div className="h-2 bg-gray-400 rounded" style={{ width: `${Math.round((r.amount / maxRow) * 100)}%` }} />
                </div>
                <Trend delta={r.delta} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
