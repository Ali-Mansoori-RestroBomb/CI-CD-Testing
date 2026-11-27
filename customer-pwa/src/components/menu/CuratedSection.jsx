/**
 * Hero "Curated for you" section — merges recommendations + bestsellers + specials.
 * Large horizontal scroll cards (140x140 image) with badges.
 *
 * `onViewDetail(item)` opens the same ItemDetailSheet the main menu list uses.
 * The photo, the name and a "View details" link all open it: before this the only
 * thing a customer could tap on a strip card was ADD, and the card carries no
 * description, so they had to add a dish to find out what it was. Without the
 * prop (older callers) the card renders as it always did.
 */
export default function CuratedSection({ items = [], getEffectivePrice, onAddToCart, onViewDetail, compact = false }) {
  if (!items?.length) return null;

  const priceFor = (item) =>
    typeof getEffectivePrice === 'function' ? getEffectivePrice(item) : item?.price ?? item?.effectivePrice ?? 0;

  const toCartItem = (item) => ({
    _id: item.menuItemId ?? item._id,
    name: item.name,
    price: priceFor(item),
    imageUrl: item.imageUrl,
  });

  return (
    <section className="mb-6 px-4 sm:px-6" aria-label="Curated for you">
      <h2 className="mb-3 text-lg font-bold text-gray-900 sm:text-xl">Curated for you</h2>
      <div className="flex gap-4 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((item) => {
          const cartItem = toCartItem(item);
          const orderCount = item.orderCount ?? 0;
          const avgRating = item.avgRating ?? item.avgStars;
          return (
            <div
              key={item.menuItemId ?? item._id}
              data-testid="curated-card"
              className={`flex shrink-0 flex-col rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden ${
                compact ? 'w-[140px]' : 'w-[180px]'
              }`}
            >
              {/* Compact hangs the Add button off the photo's bottom edge, so the card
                  loses a whole ~40px row and a third card peeks in on a phone. */}
              <div data-testid="curated-media" className="relative">
                {(() => {
                  const media = item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt=""
                      className={`w-full object-cover ${compact ? 'h-[112px]' : 'h-[140px]'}`}
                    />
                  ) : (
                    <div
                      className={`flex w-full items-center justify-center bg-gradient-to-br from-orange-50 to-amber-50 text-3xl ${
                        compact ? 'h-[112px]' : 'h-[140px]'
                      }`}
                    >
                      🍽️
                    </div>
                  );
                  // A sibling of the compact ADD button, never its parent: a button
                  // inside a button is invalid, and ADD sits on top so a tap there
                  // adds without also opening the sheet.
                  return onViewDetail ? (
                    <button
                      type="button"
                      onClick={() => onViewDetail(item)}
                      aria-label={`See details of ${item.name}`}
                      className="block w-full"
                    >
                      {media}
                    </button>
                  ) : media;
                })()}
                {compact && (
                  <button
                    type="button"
                    onClick={() => onAddToCart(cartItem, 1)}
                    className="absolute inset-x-2 bottom-1 rounded-lg border border-primary-600 bg-white py-1 text-sm font-bold text-primary-700 shadow-sm transition-transform duration-200 ease-out active:scale-95"
                  >
                    ADD
                  </button>
                )}
              </div>
              <div className={`flex flex-1 flex-col ${compact ? 'p-2' : 'p-3'}`}>
                {onViewDetail ? (
                  <button
                    type="button"
                    onClick={() => onViewDetail(item)}
                    className="truncate text-left font-semibold text-gray-900"
                  >
                    {item.name}
                  </button>
                ) : (
                  <span className="font-semibold text-gray-900 truncate">{item.name}</span>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  {orderCount > 0 && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 px-1.5 py-0.5 font-medium text-white">
                      <svg className="h-3 w-3" fill="currentColor" viewBox="0 0 24 24" aria-hidden><path d="M12 23c4.97 0 9-3.58 9-8s-4.03-8-9-8c-1.52 0-2.94.38-4.19 1.04C6.5 7.5 5 9.5 5 12c0 3.58 4.03 8 7 8 1.52 0 2.94-.38 4.19-1.04C17.5 16.5 19 14.5 19 12c0-4.42-4.03-8-7-8-1.52 0-2.94.38-4.19 1.04C6.5 7.5 5 9.5 5 12c0 3.58 4.03 8 7 8z" /></svg>
                      Bestseller
                    </span>
                  )}
                  {avgRating > 0 && (
                    <span className="text-amber-600">⭐ {Number(avgRating).toFixed(1)}</span>
                  )}
                  {orderCount > 5 && (
                    <span className="text-gray-500">{orderCount} today</span>
                  )}
                </div>
                <p className="mt-1 font-semibold text-gray-900">₹{priceFor(item)}</p>
                {onViewDetail && (
                  <button
                    type="button"
                    onClick={() => onViewDetail(item)}
                    className="mt-0.5 self-start text-xs font-medium text-primary-600 hover:underline"
                  >
                    View details
                  </button>
                )}
                {!compact && (
                  <button
                    type="button"
                    onClick={() => onAddToCart(cartItem, 1)}
                    className="mt-2 w-full rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white transition-transform duration-200 ease-out hover:bg-primary-700 active:scale-95"
                  >
                    Add
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
