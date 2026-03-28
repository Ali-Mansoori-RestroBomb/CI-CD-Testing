export default function UsualCard({ customerName, items, total, onReorder, onDismiss }) {
  const firstName = customerName ? customerName.split(' ')[0] : '';
  const summary = items
    .map(
      (i) =>
        `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''}${(i.qty || 1) > 1 ? ` × ${i.qty}` : ''}`
    )
    .join(' + ');

  return (
    <div className="rounded-2xl border border-primary-200 bg-gradient-to-br from-primary-50 to-orange-50 p-4 shadow-sm">
      <p className="text-sm font-semibold text-gray-900">
        👋 Welcome back{firstName ? `, ${firstName}` : ''}!
      </p>
      <p className="mt-1.5 line-clamp-2 text-sm text-gray-600">{summary}</p>
      <p className="mt-1 text-base font-bold text-primary-700">₹{total ?? 0}</p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={onReorder}
          className="flex-1 rounded-lg bg-primary-600 py-2.5 text-sm font-semibold text-white transition active:scale-[0.98]"
        >
          Reorder
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-medium text-gray-600 transition active:scale-[0.98]"
        >
          Change
        </button>
      </div>
    </div>
  );
}
