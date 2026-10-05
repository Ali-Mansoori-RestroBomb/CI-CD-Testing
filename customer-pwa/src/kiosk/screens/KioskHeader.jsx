/**
 * KioskHeader — slim branding bar shown at the top of every in-flow kiosk
 * screen (order-type, menu, cart, details). Shows the restaurant name (with a
 * brand-accent full stop), an optional Back control on the left, and an
 * optional live cart pill on the right whose count bumps when it changes.
 *
 * Back / cart controls only render when their handler is supplied, so screens
 * (and their tests) that omit them are unaffected.
 */
function BackIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

function BagIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 2 4 6v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6l-2-4Z" /><path d="M4 6h16" /><path d="M16 10a4 4 0 0 1-8 0" />
    </svg>
  );
}

/**
 * `orderTypeLabel` + `onChangeOrderType`: a "Dine-in · Change" pill, so a
 * customer who tapped the wrong one at the start can see it and fix it without
 * losing the cart (Benne Podi Ahmedabad, 2026-10-02).
 */
export default function KioskHeader({ restaurant, onBack, cartCount = 0, onCart, myOrdersCount = 0, onMyOrders, orderTypeLabel, onChangeOrderType }) {
  return (
    <header className="sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-stone-200 bg-white/95 px-4 backdrop-blur-sm sm:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        {onBack && (
          <button
            type="button"
            data-testid="kiosk-header-back"
            onClick={onBack}
            aria-label="Back"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-100 active:scale-95"
          >
            <BackIcon />
          </button>
        )}
        {restaurant?.logoUrl && (
          <img src={restaurant.logoUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
        )}
        <span className="truncate text-[19px] font-extrabold tracking-tight text-stone-900">
          {restaurant?.name || 'Menu'}
          <span className="text-primary-600">.</span>
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {orderTypeLabel && onChangeOrderType && (
          <button
            type="button"
            data-testid="kiosk-header-order-type"
            onClick={onChangeOrderType}
            aria-label={`${orderTypeLabel} — change`}
            className="flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-2 text-sm transition-transform active:scale-95"
          >
            <span className="font-semibold text-stone-900">{orderTypeLabel}</span>
            <span className="font-semibold text-primary-600">Change</span>
          </button>
        )}
        {onMyOrders && myOrdersCount > 0 && (
          <button
            type="button"
            data-testid="kiosk-header-my-orders"
            onClick={onMyOrders}
            aria-label={`My orders, ${myOrdersCount}`}
            className="flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-2 text-stone-800 transition-transform active:scale-95"
          >
            <BagIcon />
            <span className="hidden text-sm font-semibold sm:inline">My orders</span>
            <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-primary-600 px-1.5 text-xs font-bold text-white">{myOrdersCount}</span>
          </button>
        )}
        {onCart && cartCount > 0 && (
          <button
            type="button"
            data-testid="kiosk-header-cart"
            onClick={onCart}
            aria-label={`View cart, ${cartCount} item${cartCount === 1 ? '' : 's'}`}
            className="flex items-center gap-2 rounded-full bg-stone-900 px-3.5 py-2 text-white transition-transform active:scale-95"
          >
            <BagIcon />
            <span key={cartCount} className="animate-pill-bump text-sm font-bold tabular-nums">{cartCount}</span>
          </button>
        )}
      </div>
    </header>
  );
}
