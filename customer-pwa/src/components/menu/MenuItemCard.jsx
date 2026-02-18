import { SPICE_LABELS } from '../../constants/menu.js';

/**
 * Single menu item card for category lists. Supports price variants, review summary, and detail sheet.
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

  const btnAnim = 'transition-transform duration-200 ease-out active:scale-95';

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-shadow duration-200 hover:shadow-md">
      <div className="flex gap-4">
        <div className="min-w-0 flex-1">
          <span className="font-medium text-gray-900">{item.name}</span>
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
            <p className="mt-1 text-gray-700">
              ₹{effectivePrice}
              {item.priceVariants?.length > 0 && tablePriceZone === 'ac' && (
                <span className="text-xs text-gray-500"> (AC)</span>
              )}
              {item.priceVariants?.length > 0 && tablePriceZone === 'non_ac' && (
                <span className="text-xs text-gray-500"> (Non-AC)</span>
              )}
            </p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {dishSummary?.reviewCount > 0 && (
              <>
                <span className="text-sm text-amber-600">
                  ⭐ {dishSummary.avgStars} · {dishSummary.reviewCount} reviews
                </span>
                <button
                  type="button"
                  onClick={() => onSeeReviews(item, dishSummary)}
                  className="text-sm font-medium text-primary-600 transition-opacity duration-200 hover:opacity-80 active:opacity-70"
                >
                  See reviews
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onViewDetail(item)}
              className="text-sm font-medium text-primary-600 transition-opacity duration-200 hover:opacity-80 active:opacity-70"
            >
              View
            </button>
          </div>
          <p className="mt-0.5 text-xs text-gray-500">Customisable</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <div className="relative">
            {item.imageUrl ? (
              <img
                src={item.imageUrl}
                alt=""
                className="h-24 w-24 rounded-xl object-cover shadow-inner sm:h-28 sm:w-28"
              />
            ) : (
              <div className="h-24 w-24 rounded-xl bg-gray-100 sm:h-28 sm:w-28" />
            )}
            <button
              type="button"
              onClick={() => onAddToCart(item, 1)}
              className={`absolute bottom-0 right-0 rounded-bl-xl rounded-tr-xl bg-primary-600 px-2.5 py-1.5 text-sm font-medium text-white shadow-md ${btnAnim} hover:bg-primary-700 active:scale-90`}
              aria-label="Add"
            >
              ADD +
            </button>
          </div>
          {cartQty > 0 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onAddToCart(item, -1)}
                className={`flex h-8 w-8 items-center justify-center rounded-full border border-gray-300 text-sm font-medium text-gray-700 ${btnAnim} hover:bg-gray-50`}
                aria-label="Decrease"
              >
                −
              </button>
              <span className="w-5 text-center text-sm font-medium">{cartQty}</span>
              <button
                type="button"
                onClick={() => onAddToCart(item, 1)}
                className={`flex h-8 w-8 items-center justify-center rounded-full bg-primary-600 text-sm font-medium text-white ${btnAnim} hover:bg-primary-700 active:scale-90`}
                aria-label="Increase"
              >
                +
              </button>
            </div>
          )}
        </div>
      </div>
      <input
        type="text"
        placeholder="Add instructions (optional)"
        value={instructions}
        onChange={(e) => onSetInstruction(item._id, e.target.value)}
        className="mt-2 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm transition-colors duration-200 focus:border-primary-400 focus:outline-none focus:ring-1 focus:ring-primary-500/20"
      />
    </div>
  );
}
