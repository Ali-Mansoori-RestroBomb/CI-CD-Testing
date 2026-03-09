import React from 'react';

export default function ComboProgressBanner({ combos, onUpgradeCombo, onDismissCombo, dismissedComboIds }) {
  if (!Array.isArray(combos) || combos.length === 0) return null;

  const dismissed = dismissedComboIds instanceof Set ? dismissedComboIds : new Set(dismissedComboIds || []);

  const visibleCombos = combos.filter(
    (c) => !c.isComplete && c.missing?.length > 0 && !dismissed.has(c.offerId)
  );
  const appliedCombos = combos.filter((c) => c.isComplete);

  if (visibleCombos.length === 0 && appliedCombos.length === 0) return null;

  return (
    <div className="space-y-3">
      {visibleCombos.map((combo) => {
        const inCartTotal = combo.inCart.reduce((sum, item) => sum + (item.price || 0) * (item.requiredQty || 1), 0);
        const extraCost = Math.max(0, combo.comboPrice - inCartTotal);
        const allItems = [...combo.inCart.map((i) => i.name), ...combo.missing.map((i) => i.name)];

        return (
          <div
            key={combo.offerId}
            className="rounded-2xl border border-primary-200 bg-gradient-to-br from-primary-50 to-orange-50 p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-bold text-gray-900">Make it a combo?</p>
              <span className="shrink-0 rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-bold text-green-700">
                Save ₹{combo.savings}
              </span>
            </div>

            <p className="mt-1.5 text-xs text-gray-600">
              {combo.label}: {allItems.join(' + ')}
            </p>

            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-lg font-bold text-gray-900">₹{combo.comboPrice}</span>
              {extraCost > 0 && (
                <span className="text-sm font-medium text-primary-600">
                  Just ₹{extraCost} more
                </span>
              )}
            </div>

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => onUpgradeCombo?.(combo)}
                className="flex-1 rounded-xl bg-primary-600 py-2.5 text-sm font-semibold text-white shadow-sm active:scale-[0.98] transition-transform"
              >
                Yes, upgrade
              </button>
              <button
                type="button"
                onClick={() => onDismissCombo?.(combo.offerId)}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-medium text-gray-600 active:scale-[0.98] transition-transform"
              >
                No thanks
              </button>
            </div>
          </div>
        );
      })}

      {appliedCombos.map((combo) => (
        <div
          key={combo.offerId}
          className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-4 py-3"
        >
          <span className="text-sm text-green-600">&#10003;</span>
          <p className="text-sm font-medium text-green-700">
            {combo.label} applied — ₹{combo.savings} saved
          </p>
        </div>
      ))}
    </div>
  );
}
