import Card from '../../../components/ui/Card.jsx';
import MethodRow from './MethodRow.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function OnlineDrawer({ digital = {}, digitalOut = {}, byMethod }) {
  // Fall back to the plain amount when an older shift payload has no byMethod detail.
  const mk = (key, amount) => byMethod?.[key] || { count: 0, amount, discount: 0, items: [] };
  return (
    <Card title="Online drawer">
      <div className="divide-y divide-gray-50">
        <MethodRow label="UPI" method={mk('upi', digital.upi)} />
        <MethodRow label="Card" method={mk('card', digital.card)} />
        <MethodRow label="Online" method={mk('online', digital.online)} />
      </div>
      <div className="mt-3 flex items-center justify-between rounded-xl bg-blue-600 px-4 py-3">
        <span className="text-sm font-semibold text-blue-100">Total</span>
        <span className="tabular-nums text-xl font-black text-white">{money(digital.total)}</span>
      </div>

      {/* Money paid OUT digitally (UPI/card/bank expenses & withdrawals from the
          Expenses tab) — recorded here so it doesn't look like it vanished; it never
          touches the physical drawer, so it's not netted from the total above. */}
      {digitalOut.total > 0 && (
        <div className="mt-3 border-t border-gray-100 pt-2">
          <div className="flex items-center justify-between px-0.5 py-1.5">
            <span className="text-sm text-gray-600">Digital out · expenses</span>
            <span className="tabular-nums text-sm font-semibold text-rose-600">−{money(digitalOut.expenses)}</span>
          </div>
          {digitalOut.withdrawals > 0 && (
            <div className="flex items-center justify-between px-0.5 py-1.5">
              <span className="text-sm text-gray-600">Digital out · personal use</span>
              <span className="tabular-nums text-sm font-semibold text-rose-600">−{money(digitalOut.withdrawals)}</span>
            </div>
          )}
          {digitalOut.supplierPayments > 0 && (
            <div className="flex items-center justify-between px-0.5 py-1.5">
              <span className="text-sm text-gray-600">Digital out · supplier payments</span>
              <span className="tabular-nums text-sm font-semibold text-rose-600">−{money(digitalOut.supplierPayments)}</span>
            </div>
          )}
          <p className="px-0.5 text-[11px] text-gray-400">Paid by UPI/card/bank — doesn't change cash in drawer.</p>
        </div>
      )}

      {/* Unsettled orders (still cooking / open table) — money not yet collected, so shown
          separately and NOT included in the total above. */}
      {(digital.unpaid > 0 || byMethod?.unpaid?.count > 0) && (
        <div className="mt-3 border-t border-gray-100 pt-2">
          <MethodRow label="Unpaid · open bills" method={mk('unpaid', digital.unpaid)} />
          <p className="px-0.5 text-[11px] text-gray-400">Not yet settled — not in the total above.</p>
        </div>
      )}
    </Card>
  );
}
