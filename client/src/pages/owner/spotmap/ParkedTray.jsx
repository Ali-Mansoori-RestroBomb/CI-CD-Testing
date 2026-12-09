// client/src/pages/owner/spotmap/ParkedTray.jsx
// E7: bottom-sheet tray for parked (held) carts.
//
// ui-ux-pro-max guidance:
//   - Bottom sheet: slides from bottom; scrim 50% black; rounded-t-2xl
//   - Touch targets min 44px; "Resume" is primary (blue), "Discard" is text-red
//   - Inline SVG only — no emoji
//   - Empty state: helpful message

import { XIcon } from './spotIcons.jsx';

const formatAt = (iso) => {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

function cartTotal(cart) {
  if (!cart || !Array.isArray(cart.items)) return 0;
  return cart.items.reduce((s, i) => s + (i.lineTotal || i.price * i.quantity || 0), 0);
}

/**
 * Props:
 *   parked    [{ id, cart, at }]
 *   onResume  (id) => void
 *   onDiscard (id) => void
 *   onClose   () => void
 */
export default function ParkedTray({ parked, onResume, onDiscard, onClose }) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-end bg-black/50"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="bg-white w-full max-h-[70vh] rounded-t-2xl shadow-2xl flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-labelledby="parked-tray-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-gray-100">
          <div id="parked-tray-title" className="text-base font-black text-gray-900">
            Parked carts
            {parked.length > 0 && (
              <span className="ml-2 text-sm font-bold text-gray-500">({parked.length})</span>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
            style={{ minWidth: 36, minHeight: 36 }}
          >
            <XIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="overflow-y-auto flex-1 p-4">
          {parked.length === 0 ? (
            <div className="py-10 text-center">
              <div className="text-sm font-bold text-gray-400">No parked carts</div>
              <div className="text-xs text-gray-400 mt-1">Hold an order to park it here</div>
            </div>
          ) : (
            <ul className="space-y-2" aria-label="Parked carts">
              {parked.map((entry) => {
                const total = cartTotal(entry.cart);
                const label = entry.cart?.target?.label || 'Counter';
                const itemCount = entry.cart?.items?.length || 0;
                return (
                  <li key={entry.id} className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-extrabold text-gray-900 truncate">{label}</div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        {itemCount} item{itemCount !== 1 ? 's' : ''}
                        {total > 0 ? ` · ₹${Math.round(total)}` : ''}
                        {entry.at ? ` · ${formatAt(entry.at)}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => onDiscard(entry.id)}
                        className="text-xs font-bold text-red-500 hover:text-red-700 px-2 py-1.5 rounded-lg hover:bg-red-50 transition-colors cursor-pointer min-h-[36px]"
                      >
                        Discard
                      </button>
                      <button
                        onClick={() => onResume(entry.id)}
                        className="bg-blue-600 text-white text-xs font-extrabold px-3 py-2 rounded-xl hover:bg-blue-700 transition-colors cursor-pointer min-h-[36px]"
                      >
                        Resume
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
