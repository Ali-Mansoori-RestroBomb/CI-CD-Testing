/**
 * CartScreen — review + adjust the kiosk cart before checkout.
 *
 * Lists each cart line (`useKioskCart` shape: `{ lineId, name, variantLabel,
 * addOns, price, qty }`) with its variant + add-on sub-label, a per-line
 * qty stepper calling `onQty(lineId, +1/-1)`, and a remove control calling
 * `onRemove(lineId)`. "Add more" reopens the menu via `onAddMore`. The
 * running `cart.total` is shown above a "Checkout" button (`onCheckout`).
 */
function MinusIcon() {
  return (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 12h14" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 5v14M5 12h14" />
    </svg>
  );
}

function RemoveIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M4 7h16M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3"
      />
    </svg>
  );
}

function AddMoreIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v14M5 12h14" />
    </svg>
  );
}

function lineSubLabel(line) {
  const parts = [];
  if (line.variantLabel) parts.push(line.variantLabel);
  (line.addOns || []).forEach((addOn) => parts.push(`+${addOn.label}`));
  return parts.join(' · ');
}

export default function CartScreen({ cart, onQty, onRemove, onAddMore, onCheckout }) {
  const items = cart?.items || [];

  return (
    <div
      data-testid="kiosk-cart-screen"
      className="flex min-h-screen w-full flex-col bg-gray-50 px-4 py-6"
    >
      <p className="mb-4 text-2xl font-extrabold text-gray-900">Your cart</p>

      {items.length === 0 ? (
        <p className="text-base text-gray-500" data-testid="kiosk-cart-empty">
          Your cart is empty.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {items.map((line) => {
            const subLabel = lineSubLabel(line);
            return (
              <div
                key={line.lineId}
                data-testid={`kiosk-cart-line-${line.lineId}`}
                className="flex items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-bold text-gray-900">{line.name}</p>
                  {subLabel && <p className="truncate text-sm text-gray-500">{subLabel}</p>}
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    data-testid={`kiosk-cart-qty-dec-${line.lineId}`}
                    aria-label={`Decrease quantity of ${line.name}`}
                    onClick={() => onQty(line.lineId, -1)}
                    className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-primary-600 text-primary-600 active:scale-95"
                  >
                    <MinusIcon />
                  </button>
                  <span
                    data-testid={`kiosk-cart-qty-value-${line.lineId}`}
                    className="w-6 text-center text-base font-extrabold text-gray-900"
                  >
                    {line.qty}
                  </span>
                  <button
                    type="button"
                    data-testid={`kiosk-cart-qty-inc-${line.lineId}`}
                    aria-label={`Increase quantity of ${line.name}`}
                    onClick={() => onQty(line.lineId, 1)}
                    className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-primary-600 text-primary-600 active:scale-95"
                  >
                    <PlusIcon />
                  </button>
                  <span className="w-16 text-right text-base font-bold text-gray-900">
                    ₹{line.price * line.qty}
                  </span>
                  <button
                    type="button"
                    data-testid={`kiosk-cart-remove-${line.lineId}`}
                    aria-label={`Remove ${line.name}`}
                    onClick={() => onRemove(line.lineId)}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-gray-400 active:bg-gray-100"
                  >
                    <RemoveIcon />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <button
        type="button"
        data-testid="kiosk-cart-add-more"
        onClick={onAddMore}
        className="mt-4 flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gray-300 py-3 text-base font-bold text-primary-600 active:scale-95"
      >
        <AddMoreIcon />
        Add more items
      </button>

      <div className="mt-auto flex items-center justify-between pt-6">
        <span className="text-lg font-bold text-gray-700">Total</span>
        <span data-testid="kiosk-cart-total" className="text-2xl font-extrabold text-gray-900">
          ₹{cart?.total ?? 0}
        </span>
      </div>

      <button
        type="button"
        data-testid="kiosk-cart-checkout"
        disabled={items.length === 0}
        onClick={onCheckout}
        className="mt-4 min-h-[56px] w-full rounded-2xl bg-primary-600 text-lg font-extrabold text-white shadow-widget transition-transform active:scale-95 disabled:opacity-40"
      >
        Checkout
      </button>
    </div>
  );
}
