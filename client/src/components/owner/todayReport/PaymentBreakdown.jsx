/**
 * Payment split — Cash / UPI / Card / Online / Unpaid.
 * Vertical list of bars so it stacks cleanly next to TopItemsList on ≥md.
 */

const PAYMENT_META = {
  cash: { label: 'Cash', color: 'bg-emerald-500' },
  upi: { label: 'UPI', color: 'bg-indigo-500' },
  card: { label: 'Card', color: 'bg-blue-500' },
  online: { label: 'Online', color: 'bg-fuchsia-500' },
  unpaid: { label: 'Unpaid / tab', color: 'bg-gray-400' },
};

const formatMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

export default function PaymentBreakdown({ byPayment }) {
  const entries = Object.entries(byPayment || {}).map(([key, v]) => ({
    key,
    label: PAYMENT_META[key]?.label || key,
    color: PAYMENT_META[key]?.color || 'bg-gray-400',
    orders: v?.orders || 0,
    revenue: v?.revenue || 0,
  }));
  const total = entries.reduce((sum, e) => sum + e.revenue, 0);

  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-card max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-gray-900">Payments</h3>
        <span className="text-xs text-gray-500">{formatMoney(total)} collected</span>
      </div>
      {total <= 0 ? (
        <p className="text-sm text-gray-500">No payments yet today.</p>
      ) : (
        <ul className="space-y-2.5">
          {entries
            .filter((e) => e.orders > 0 || e.revenue > 0)
            .sort((a, b) => b.revenue - a.revenue)
            .map((e) => {
              const pct = total > 0 ? (e.revenue / total) * 100 : 0;
              return (
                <li key={e.key}>
                  <div className="mb-1 flex items-center justify-between text-xs text-gray-600">
                    <span className="font-medium text-gray-700">{e.label}</span>
                    <span className="tabular-nums">
                      {formatMoney(e.revenue)}
                      <span className="ml-1 text-gray-400">· {e.orders} ord</span>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                    <div
                      className={`h-full ${e.color}`}
                      style={{ width: `${Math.max(2, pct)}%` }}
                      title={`${pct.toFixed(1)}%`}
                    />
                  </div>
                </li>
              );
            })}
        </ul>
      )}
    </div>
  );
}
