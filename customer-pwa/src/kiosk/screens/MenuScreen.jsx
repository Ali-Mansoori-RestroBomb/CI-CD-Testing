/**
 * MenuScreen — category rail + item grid + running cart bar.
 *
 * The big sticky category rail filters the visible grid to `itemsByCategory`
 * for the tapped category. Each item card renders a veg/non-veg mark, name,
 * and price; items with `priceVariants` and/or `modifierGroups` get a
 * "Customize" button (opens ItemSheet via `onCustomize`), everything else
 * gets a one-tap "Add" button (`onQuickAdd`) — this mirrors what the sheet
 * needs vs. what can go straight into the cart. The cart bar is hidden while
 * empty and otherwise shows the live `cart.count`/`cart.total`, tapping
 * through to the Cart screen via `onViewCart`.
 */
import { useState } from 'react';

function VegMark({ veg }) {
  const color = veg ? 'text-success-600' : 'text-danger-600';
  return (
    <svg
      viewBox="0 0 20 20"
      className={`h-3.5 w-3.5 shrink-0 ${color}`}
      role="img"
      aria-label={veg ? 'Vegetarian' : 'Non-vegetarian'}
    >
      <rect x="1.5" y="1.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="10" cy="10" r="4.2" fill="currentColor" />
    </svg>
  );
}

function CartIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M3 3h2l.4 2M7 13h10l3-8H5.4M7 13L5.4 5M7 13l-2 5h13M9 21a1 1 0 100-2 1 1 0 000 2zm8 0a1 1 0 100-2 1 1 0 000 2z"
      />
    </svg>
  );
}

function priceLabel(item) {
  if (item.priceVariants?.length) {
    const min = Math.min(...item.priceVariants.map((v) => v.price));
    return `from ₹${min}`;
  }
  return `₹${item.price}`;
}

function isCustomizable(item) {
  return Boolean(item.priceVariants?.length || item.modifierGroups?.length);
}

export default function MenuScreen({
  categories,
  itemsByCategory,
  cart,
  onCustomize,
  onQuickAdd,
  onViewCart,
}) {
  const [activeCategory, setActiveCategory] = useState(categories?.[0] || null);
  const effectiveCategory = categories?.includes(activeCategory) ? activeCategory : categories?.[0];
  const items = (effectiveCategory && itemsByCategory?.[effectiveCategory]) || [];

  return (
    <div data-testid="kiosk-menu-screen" className="flex min-h-screen w-full flex-col bg-gray-50 pb-28">
      <div className="sticky top-0 z-10 flex gap-2 overflow-x-auto bg-white px-4 py-3 shadow-sm">
        {(categories || []).map((category) => {
          const selected = category === effectiveCategory;
          return (
            <button
              key={category}
              type="button"
              data-testid={`kiosk-category-${category}`}
              aria-pressed={selected}
              onClick={() => setActiveCategory(category)}
              className={`min-h-[44px] shrink-0 rounded-xl px-5 py-2.5 text-base font-bold transition-colors ${
                selected ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700'
              }`}
            >
              {category}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-4 px-4 py-4 sm:grid-cols-3">
        {items.map((item) => {
          const customizable = isCustomizable(item);
          return (
            <div
              key={item._id}
              data-testid={`kiosk-item-${item._id}`}
              className="flex flex-col gap-2 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm"
            >
              {item.imageUrl ? (
                <img
                  src={item.imageUrl}
                  alt={item.name}
                  className="h-24 w-full rounded-xl object-cover"
                />
              ) : (
                <div className="h-24 w-full rounded-xl bg-gray-100" aria-hidden />
              )}
              <div className="flex items-center gap-1.5">
                <VegMark veg={item.isVeg !== false} />
                <p className="line-clamp-2 flex-1 text-sm font-bold text-gray-900">{item.name}</p>
              </div>
              <p className="text-sm font-semibold text-gray-600">{priceLabel(item)}</p>
              <button
                type="button"
                data-testid={`kiosk-item-action-${item._id}`}
                onClick={() => (customizable ? onCustomize(item) : onQuickAdd(item))}
                className={`mt-auto min-h-[44px] rounded-xl px-3 py-2.5 text-sm font-extrabold transition-transform active:scale-95 ${
                  customizable
                    ? 'border-2 border-primary-600 text-primary-600'
                    : 'bg-primary-600 text-white'
                }`}
              >
                {customizable ? 'Customize' : 'Add'}
              </button>
            </div>
          );
        })}
      </div>

      {cart?.count > 0 && (
        <button
          type="button"
          data-testid="kiosk-cart-bar"
          onClick={onViewCart}
          className="fixed inset-x-4 bottom-4 flex min-h-[56px] items-center justify-between rounded-2xl bg-primary-600 px-5 py-4 text-white shadow-widget active:scale-95"
        >
          <span className="flex items-center gap-2 text-base font-bold">
            <CartIcon />
            {cart.count} item{cart.count === 1 ? '' : 's'}
          </span>
          <span className="text-base font-extrabold">View cart · ₹{cart.total} ›</span>
        </button>
      )}
    </div>
  );
}
