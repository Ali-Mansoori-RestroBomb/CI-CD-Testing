/**
 * Top 5 items today — ordered by qty, revenue shown.
 */

const formatMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

export default function TopItemsList({ items }) {
  const list = Array.isArray(items) ? items : [];
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-card max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-gray-900">Top items</h3>
        <span className="text-xs text-gray-500">By quantity</span>
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-gray-500">No items sold yet today.</p>
      ) : (
        <ol className="space-y-2">
          {list.map((it, i) => (
            <li
              key={`${it.menuItemId || 'x'}-${i}`}
              className="flex items-baseline justify-between gap-3 border-b border-gray-100 pb-2 last:border-none last:pb-0"
            >
              <span className="flex items-baseline gap-2 truncate">
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-primary-50 px-1 text-xs font-semibold text-primary-700">
                  {i + 1}
                </span>
                <span className="truncate text-sm font-medium text-gray-800" title={it.name}>
                  {it.name}
                </span>
              </span>
              <span className="shrink-0 text-right text-xs tabular-nums text-gray-600">
                <span className="font-semibold text-gray-800">{it.qty}</span>
                <span className="mx-1 text-gray-400">·</span>
                <span>{formatMoney(it.revenue)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
