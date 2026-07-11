/**
 * Active-filter chips + Clear all. Each chip carries its own clear() so the parent
 * doesn't need a switch.
 * @param chips      [{ key, label, clear }]
 * @param onClearAll () => void
 */
export default function OrdersFilterChips({ chips, onClearAll }) {
  if (!chips.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-gray-400">Filters:</span>
      {chips.map((c) => (
        <span key={c.key} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600">
          {c.label}
          <button
            type="button"
            aria-label={`Remove ${c.label} filter`}
            onClick={() => c.clear()}
            className="text-gray-400 transition hover:text-gray-800"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={onClearAll}
        className="text-xs font-semibold text-gray-500 underline-offset-2 transition hover:text-gray-900 hover:underline"
      >
        Clear all
      </button>
    </div>
  );
}
