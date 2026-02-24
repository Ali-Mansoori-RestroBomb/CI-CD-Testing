import { useState, useEffect } from 'react';
import { SPICE_LABELS } from '../../constants/menu.js';

/**
 * Single menu item card for category lists. Supports price variants, review summary, and detail sheet.
 * Instructions are collapsed by default; "Add note" expands inline input.
 */
export default function MenuItemCard({
  item,
  effectivePrice,
  cartQty,
  instructions,
  showVariantSelector,
  selectedVariant,
  dishSummary,
  isSuggested,
  tablePriceZone,
  onAddToCart,
  onSetInstruction,
  onVariantSelect,
  onSeeReviews,
  onViewDetail,
}) {
  const itemId = item._id?.toString?.() ?? item._id;
  const [showInstructions, setShowInstructions] = useState(!!(instructions && instructions.trim()));
  const hasVariants = (item.priceVariants?.length ?? 0) > 0;
  useEffect(() => {
    if (instructions && instructions.trim()) setShowInstructions(true);
  }, [instructions]);

  const btnAnim = 'transition-transform duration-200 ease-out active:scale-95';

  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm transition-shadow duration-200 hover:shadow-md sm:p-5">
      <div className="flex gap-4">
        <div className="min-w-0 flex-1">
          <span className="text-base font-semibold text-gray-900 sm:text-lg">{item.name}</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {item.isVeg !== false && (
              <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">Veg</span>
            )}
            {item.spiceLevel && item.spiceLevel !== 'none' && SPICE_LABELS[item.spiceLevel] && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">
                {SPICE_LABELS[item.spiceLevel]}
              </span>
            )}
            {isSuggested && (
              <span className="rounded bg-primary-100 px-1.5 py-0.5 text-xs text-primary-800">
                Highly reordered
              </span>
            )}
          </div>
          {item.description && (
            <p className="mt-1 line-clamp-2 text-sm text-gray-500">{item.description}</p>
          )}
          {item.priceVariants?.length > 0 && showVariantSelector ? (
            <div className="mt-2">
              <p className="text-xs font-medium text-gray-600">Choose option:</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {item.priceVariants.map((v) => {
                  const isSelected = (selectedVariant?.key ?? item.priceVariants[0].key) === v.key;
                  return (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => onVariantSelect(itemId, { key: v.key, label: v.label, price: v.price })}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-all duration-200 active:scale-95 ${
                        isSelected
                          ? 'border-primary-600 bg-primary-50 text-primary-700 ring-1 ring-primary-200'
                          : 'border-gray-300 bg-white text-gray-700 hover:border-gray-400'
                      }`}
                    >
                      {v.label} — ₹{v.price}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="mt-1 font-semibold text-gray-900">
              ₹{effectivePrice}
              {item.priceVariants?.length > 0 && tablePriceZone === 'ac' && (
                <span className="text-xs text-gray-500"> (AC)</span>
              )}
              {item.priceVariants?.length > 0 && tablePriceZone === 'non_ac' && (
                <span className="text-xs text-gray-500"> (Non-AC)</span>
              )}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            {dishSummary?.reviewCount > 0 && (
              <>
                <span className="text-xs text-amber-600">
                  ⭐ {dishSummary.avgStars} · {dishSummary.reviewCount}
                </span>
                <button
                  type="button"
                  onClick={() => onSeeReviews(item, dishSummary)}
                  className="text-xs font-medium text-primary-600 underline-offset-2 hover:underline"
                >
                  See reviews
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onViewDetail(item)}
              className="text-xs font-medium text-primary-600 underline-offset-2 hover:underline"
            >
              View
            </button>
          </div>
          {hasVariants && (
            <p className="mt-0.5 text-xs text-gray-400">Customisable</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <div className="relative">
            {item.imageUrl ? (
              <img
                src={item.imageUrl}
                alt=""
                className="h-28 w-28 rounded-xl object-cover shadow-inner sm:h-32 sm:w-32"
              />
            ) : (
              <div className="h-28 w-28 rounded-xl bg-gray-100 sm:h-32 sm:w-32" />
            )}
            <button
              type="button"
              onClick={() => onAddToCart(item, 1)}
              className={`absolute bottom-0 right-0 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-bl-xl rounded-tr-xl bg-primary-600 px-2.5 py-2 text-sm font-medium text-white shadow-md ${btnAnim} hover:bg-primary-700 active:scale-90`}
              aria-label="Add"
            >
              ADD +
            </button>
          </div>
          {cartQty > 0 && (
            <div className="flex min-h-[44px] items-center gap-1">
              <button
                type="button"
                onClick={() => onAddToCart(item, -1)}
                className={`flex h-10 w-10 items-center justify-center rounded-full border border-gray-300 text-sm font-medium text-gray-700 ${btnAnim} hover:bg-gray-50`}
                aria-label="Decrease"
              >
                −
              </button>
              <span className="w-6 text-center text-sm font-medium">{cartQty}</span>
              <button
                type="button"
                onClick={() => onAddToCart(item, 1)}
                className={`flex h-10 w-10 items-center justify-center rounded-full bg-primary-600 text-sm font-medium text-white ${btnAnim} hover:bg-primary-700 active:scale-90`}
                aria-label="Increase"
              >
                +
              </button>
            </div>
          )}
        </div>
      </div>
      {showInstructions ? (
        <div className="mt-3">
          <input
            type="text"
            placeholder="Add instructions (optional)"
            value={instructions}
            onChange={(e) => onSetInstruction(item._id, e.target.value)}
            onBlur={() => !(instructions && instructions.trim()) && setShowInstructions(false)}
            autoFocus
            className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm transition-colors duration-200 focus:border-primary-400 focus:outline-none focus:ring-1 focus:ring-primary-500/20"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setShowInstructions(true)}
          className="mt-2 text-xs font-medium text-primary-600 underline-offset-2 hover:underline"
        >
          Add note
        </button>
      )}
    </div>
  );
}
