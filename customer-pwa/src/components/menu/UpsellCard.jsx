import { useEffect } from 'react';

const UPSELL_AUTO_DISMISS_MS = 8000;

export default function UpsellCard({
  triggerItemName,
  suggestions = [],
  onAdd,
  onDismiss,
}) {
  useEffect(() => {
    if (suggestions.length === 0) return;
    const t = setTimeout(() => onDismiss(), UPSELL_AUTO_DISMISS_MS);
    return () => clearTimeout(t);
  }, [suggestions.length, onDismiss]);

  if (!suggestions.length) return null;

  return (
    <div
      className="cinematic-enter fixed inset-x-0 bottom-0 z-40 rounded-t-2xl border-t border-gray-200 bg-white shadow-lg"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      role="dialog"
      aria-label="Suggested add-ons"
    >
      <div className="p-4">
        <p className="mb-3 text-sm font-semibold text-gray-900">
          Great with your {triggerItemName}!
        </p>
        <div className="flex gap-3 overflow-x-auto pb-2">
          {suggestions.slice(0, 3).map((item) => (
            <div
              key={item.menuItemId?.toString?.() ?? item.menuItemId}
              className="flex w-[140px] shrink-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-gray-50"
            >
              <div className="aspect-[3/2] w-full bg-gray-100">
                {item.imageUrl ? (
                  <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-2xl">🍽️</div>
                )}
              </div>
              <div className="p-2">
                <p className="line-clamp-2 text-sm font-medium text-gray-900">{item.name}</p>
                <p className="mt-0.5 text-xs font-semibold text-gray-700">₹{item.price}</p>
                <button
                  type="button"
                  onClick={() => onAdd(item, 'upsell')}
                  className="mt-2 w-full rounded-lg bg-primary-600 px-2 py-1.5 text-xs font-semibold text-white active:scale-95"
                >
                  + Add
                </button>
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="mt-3 w-full rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-600"
        >
          No thanks
        </button>
      </div>
    </div>
  );
}
