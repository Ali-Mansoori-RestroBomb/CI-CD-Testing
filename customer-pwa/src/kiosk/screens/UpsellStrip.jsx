/**
 * UpsellStrip — "You might also like" row shown in the kiosk cart, fed by the
 * whole-cart upsell engine. Presentational: renders nothing when there are no
 * suggestions; the parent resolves the item + does the add.
 */
export default function UpsellStrip({ suggestions = [], onAdd }) {
  if (!suggestions?.length) return null;

  return (
    <div className="shrink-0 border-t border-stone-100 bg-white px-4 py-3 sm:px-6">
      <p className="mb-2 text-sm font-semibold text-stone-700">You might also like</p>
      <div className="flex gap-3 overflow-x-auto pb-1">
        {suggestions.slice(0, 3).map((s) => (
          <button
            key={s.menuItemId}
            type="button"
            onClick={() => onAdd?.(s.menuItemId)}
            className="flex w-40 shrink-0 flex-col rounded-2xl border border-stone-200 bg-stone-50 p-2.5 text-left transition active:scale-[0.98]"
          >
            {s.imageUrl ? (
              <img src={s.imageUrl} alt="" className="mb-2 h-20 w-full rounded-xl object-cover" />
            ) : (
              <div className="mb-2 h-20 w-full rounded-xl bg-stone-200" />
            )}
            <span className="truncate text-sm font-semibold text-stone-900">{s.name}</span>
            <div className="mt-1 flex items-center justify-between">
              <span className="text-sm font-medium text-stone-600">₹{s.price}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-primary-600 px-2.5 py-1 text-xs font-bold text-white">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                Add
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
