export default function CartFooter({
  subtotal,
  total,
  orderType,
  deliveryCharge,
  customerName,
  customerPhone,
  onCustomerNameChange,
  onCustomerPhoneChange,
  onPlaceOrder,
  placing,
  disabled,
  canPlaceOrder = true,
}) {
  const displayTotal = orderType === 'delivery' ? total : subtotal;

  return (
    <footer className="fixed bottom-0 left-0 right-0 border-t border-gray-200 bg-white p-4 safe-area-inset-bottom">
      <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-gray-500">
            {orderType === 'delivery' && deliveryCharge > 0 ? 'Subtotal + Delivery' : 'Subtotal'}
          </p>
          <p className="text-xl font-semibold text-gray-900">₹{displayTotal}</p>
        </div>
        <input
          type="text"
          placeholder="Your name"
          value={customerName}
          onChange={(e) => onCustomerNameChange(e.target.value)}
          className="w-24 rounded-lg border border-gray-300 px-2 py-2 text-sm"
        />
        <input
          type="tel"
          placeholder="Phone"
          value={customerPhone}
          onChange={(e) => onCustomerPhoneChange(e.target.value)}
          className="w-28 rounded-lg border border-gray-300 px-2 py-2 text-sm"
        />
        {canPlaceOrder ? (
          <button
            type="button"
            onClick={onPlaceOrder}
            disabled={disabled || placing}
            className="min-w-[10rem] flex-1 rounded-lg bg-primary-600 px-4 py-3 font-medium text-white disabled:opacity-50 sm:flex-none"
          >
            {placing ? 'Placing…' : `Place order – ₹${displayTotal}`}
          </button>
        ) : (
          <p className="min-w-[10rem] flex-1 text-sm text-gray-500 sm:flex-none">
            Only the person who started the group can place the order.
          </p>
        )}
      </div>
    </footer>
  );
}
