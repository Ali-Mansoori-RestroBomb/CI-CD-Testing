/**
 * UsualSheet — "↺ Your usual" reorder for the phone kiosk. Lists the returning
 * customer's last-order items with one "Add all" action. Presentational: the
 * parent resolves availability and does the cart adds.
 */
function CloseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" /><path d="m6 6 12 12" />
    </svg>
  );
}

export default function UsualSheet({ items = [], unavailableCount = 0, onAddAll, onClose }) {
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-stone-50">
      <header className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3">
        <h2 className="text-lg font-semibold text-stone-800">Your usual</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 text-stone-500 hover:bg-stone-100">
          <CloseIcon />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        <ul className="mx-auto flex max-w-md flex-col gap-2">
          {items.map((it, i) => (
            <li key={i} className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-4 py-3">
              <span className="font-medium text-stone-800">{it.name}</span>
              <span className="text-sm text-stone-400">× {it.quantity ?? it.qty ?? 1}</span>
            </li>
          ))}
        </ul>
        {unavailableCount > 0 && (
          <p className="mx-auto mt-3 max-w-md text-center text-xs text-amber-600">
            {unavailableCount} item{unavailableCount > 1 ? 's are' : ' is'} unavailable today and won’t be added.
          </p>
        )}
      </div>

      <div className="shrink-0 border-t border-stone-200 bg-white px-4 py-3">
        <button
          type="button"
          data-testid="usual-add-all"
          onClick={() => onAddAll?.()}
          disabled={items.length === 0}
          className="w-full rounded-2xl bg-primary-600 py-3.5 text-base font-extrabold text-white disabled:opacity-50 active:scale-[0.99]"
        >
          Add all to cart
        </button>
      </div>
    </div>
  );
}
