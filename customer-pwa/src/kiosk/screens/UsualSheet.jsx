/**
 * UsualSheet — "↺ Your usual" reorder for the phone kiosk. Shows the returning
 * customer's last-order items as appetising cards (image · price · qty) with a
 * per-item Add (with live "added" feedback) plus an "Add all" shortcut.
 * Presentational: the parent resolves menu data + does the cart adds.
 */
import { useState } from 'react';

function CloseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" /><path d="m6 6 12 12" />
    </svg>
  );
}
function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 13l4 4L19 7" />
    </svg>
  );
}

export default function UsualSheet({ items = [], onAddItem, onAddAll, onClose }) {
  const [added, setAdded] = useState({}); // menuItemId -> count added this session
  const available = items.filter((it) => it.available !== false);
  const unavailableCount = items.length - available.length;

  const addOne = (it) => {
    const qty = it.quantity ?? it.qty ?? 1;
    onAddItem?.(it.menuItemId, qty);
    setAdded((prev) => ({ ...prev, [it.menuItemId]: (prev[it.menuItemId] || 0) + 1 }));
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-stone-50 bg-gradient-to-b from-primary-100 via-stone-50 to-stone-50">
      <header className="flex items-start justify-between px-5 pt-5 pb-3">
        <div>
          <h2 className="text-xl font-extrabold leading-tight text-stone-900">Welcome back 👋</h2>
          <p className="text-sm text-stone-500">Your usual — tap to add, or grab it all.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="mt-1 rounded-full p-1 text-stone-400 hover:bg-white/60">
          <CloseIcon />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-5 pb-4">
        <ul className="mx-auto flex max-w-md flex-col gap-3">
          {items.map((it, i) => {
            const gone = it.available === false;
            const count = added[it.menuItemId] || 0;
            return (
              <li key={it.menuItemId || i}>
                <div className={`flex items-center gap-3.5 rounded-3xl border border-stone-100 bg-white p-3 shadow-sm ${gone ? 'opacity-60' : ''}`}>
                  {it.imageUrl ? (
                    <img src={it.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover" />
                  ) : (
                    <div className="h-16 w-16 shrink-0 rounded-2xl bg-gradient-to-br from-stone-100 to-stone-200" />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-base font-bold text-stone-900">{it.name}</span>
                    <span className="text-sm text-stone-500">
                      {it.price != null && <span className="font-semibold text-stone-700">₹{it.price}</span>}
                      {it.price != null && ' · '}last time ×{it.quantity ?? it.qty ?? 1}
                    </span>
                  </div>
                  {gone ? (
                    <span className="shrink-0 rounded-full bg-stone-100 px-3 py-1.5 text-xs font-semibold text-stone-400">Unavailable</span>
                  ) : (
                    <button
                      type="button"
                      data-testid={`usual-add-${it.menuItemId}`}
                      onClick={() => addOne(it)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-4 py-2 text-sm font-bold shadow-sm transition-transform [touch-action:manipulation] active:scale-95 ${
                        count > 0 ? 'bg-green-600 text-white' : 'bg-gradient-to-br from-primary-500 to-primary-600 text-white'
                      }`}
                    >
                      {count > 0 ? (<><CheckIcon /> {count > 1 ? `×${count}` : 'Added'}</>) : (<><PlusIcon /> Add</>)}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {unavailableCount > 0 && (
          <p className="mx-auto mt-3 max-w-md text-center text-xs text-amber-600">
            {unavailableCount} item{unavailableCount > 1 ? 's' : ''} from last time {unavailableCount > 1 ? 'are' : 'is'} unavailable today.
          </p>
        )}
      </div>

      <div className="shrink-0 border-t border-stone-200 bg-white px-5 py-3">
        <button
          type="button"
          data-testid="usual-add-all"
          onClick={() => onAddAll?.()}
          disabled={available.length === 0}
          className="w-full rounded-2xl bg-gradient-to-br from-primary-500 to-primary-600 py-3.5 text-base font-extrabold text-white shadow-md shadow-primary-600/25 [touch-action:manipulation] active:scale-[0.99] disabled:opacity-50"
        >
          Add all to cart{available.length ? ` (${available.length})` : ''}
        </button>
      </div>
    </div>
  );
}
