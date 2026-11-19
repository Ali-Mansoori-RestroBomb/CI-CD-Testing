import Card from '../../../components/ui/Card.jsx';
import MethodRow from './MethodRow.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

function Row({ label, value, sign, tone }) {
  const signCls = tone === 'add' ? 'text-emerald-600' : 'text-gray-400';
  return (
    <div className="flex items-center justify-between py-2 text-sm">
      <span className="text-gray-600">
        {sign && <span className={`mr-1 font-semibold ${signCls}`}>{sign}</span>}{label}
      </span>
      <span className="tabular-nums font-medium text-gray-900">{money(value)}</span>
    </div>
  );
}

export default function DrawerSummary({ current }) {
  const c = current?.cash || {};
  // Per-method detail (count + top items) for the cash bucket; fall back to the plain
  // sales amount when an older shift payload has no byMethod.
  const cashMethod = current?.byMethod?.cash || { count: 0, amount: c.sales, discount: 0, items: [] };
  return (
    <Card title="Cash drawer">
      <div className="divide-y divide-gray-50">
        <Row label="Opening float" value={current?.openingFloat} />
        {/* Cash sales — tap to see what sold on cash. Discount stays on its own row below. */}
        <MethodRow label="Cash sales" method={cashMethod} sign="+" tone="add" showDiscount={false} />
        <Row label="Deposits" value={c.deposits} sign="+" tone="add" />
        <Row label="Expenses" value={c.expenses} sign="−" />
        <Row label="Personal use" value={c.withdrawals} sign="−" />
        {c.supplierPayments > 0 && <Row label="Paid to suppliers" value={c.supplierPayments} sign="−" />}
      </div>
      {/* Info only — sales above are already NET of discounts (settle writes net
          totals onto orders), so this is never subtracted from expected cash. */}
      {c.discounts > 0 && (
        <p className="mt-2 text-xs font-medium text-emerald-700">
          Discounts / free bills given today: {money(c.discounts)} (already reflected in sales — not deducted again)
        </p>
      )}
      <div className="mt-3 flex items-center justify-between rounded-xl bg-gray-900 px-4 py-3">
        <span className="text-sm font-semibold text-gray-300">Expected in drawer</span>
        <span className="tabular-nums text-xl font-black text-white">{money(c.expected)}</span>
      </div>
    </Card>
  );
}
