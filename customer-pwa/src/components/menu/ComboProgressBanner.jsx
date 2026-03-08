import React from 'react';

export default function ComboProgressBanner({ combos, onAddItem }) {
  if (!Array.isArray(combos) || combos.length === 0) return null;

  return (
    <div className="overflow-x-auto scrollbar-hide -mx-1 px-1 pb-2">
      <div className="flex gap-3" style={{ minWidth: 'min-content' }}>
        {combos.map((combo) => (
          <div
            key={combo.offerId}
            className={`flex-shrink-0 w-72 rounded-xl p-3 border ${
              combo.isComplete
                ? 'bg-green-50 border-green-200'
                : 'bg-orange-50 border-orange-200'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="font-semibold text-sm truncate">{combo.label}</span>
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                combo.isComplete ? 'bg-green-100 text-green-700' : 'bg-orange-100 text-orange-700'
              }`}>
                Save ₹{combo.savings}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5 mb-2">
              {combo.inCart.map((item) => (
                <span key={item.id} className="inline-flex items-center gap-1 text-xs bg-green-100 text-green-700 rounded-full px-2 py-0.5">
                  {item.name} <span>✓</span>
                </span>
              ))}
              {combo.missing.map((item) => (
                <button
                  key={item.id}
                  onClick={() => onAddItem?.(item)}
                  className="inline-flex items-center gap-1 text-xs bg-white border border-dashed border-orange-300 text-orange-600 rounded-full px-2 py-0.5 hover:bg-orange-50 transition-colors"
                >
                  {item.name} <span className="font-bold">+</span>
                </button>
              ))}
            </div>

            {combo.isComplete ? (
              <p className="text-xs text-green-600 font-medium">
                Combo applied! ₹{combo.savings} saved
              </p>
            ) : combo.missing.length === 1 ? (
              <button
                onClick={() => onAddItem?.(combo.missing[0])}
                className="w-full text-center text-xs font-semibold py-1.5 rounded-lg bg-orange-500 text-white hover:bg-orange-600 transition-colors"
              >
                Add {combo.missing[0].name} — Save ₹{combo.savings}
              </button>
            ) : (
              <p className="text-xs text-orange-600">
                Add {combo.missing.length} more items to unlock this combo
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
