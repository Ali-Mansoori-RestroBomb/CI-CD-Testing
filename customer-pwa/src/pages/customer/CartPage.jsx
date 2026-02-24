import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';

export default function CartPage() {
  const navigate = useNavigate();
  const ctx = useCustomerSession();
  const {
    cart,
    tableInfo,
    sessionBasePath,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    orderType,
    deliveryAddress,
    deliveryLandmark,
    setDeliveryAddress,
    setDeliveryLandmark,
    deliveryPhone,
    setDeliveryPhone,
    minOrderValue,
    deliveryCharge,
    subtotal,
    total,
    canPlaceDelivery,
    canPlaceOrder,
    placing,
    handlePlaceOrder,
    error,
    setError,
    addToCart,
    activeOffers,
    offerCode,
    setOfferCode,
    offerId,
    setOfferId,
  } = ctx;
  const [offerInput, setOfferInput] = useState('');
  const appliedOffer = offerId
    ? activeOffers?.find((o) => o.id === offerId)
    : offerCode?.trim()
      ? activeOffers?.find((o) => o.code && o.code.toLowerCase() === offerCode.trim().toLowerCase()) || { label: offerCode.trim() }
      : null;

  const updateQty = (line, delta) => {
    const item = {
      _id: line.menuItemId,
      name: line.name,
      price: line.price,
    };
    addToCart(item, delta, line.price);
  };

  if (cart.length === 0) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
        <p className="text-gray-600">Your cart is empty.</p>
        <button
          type="button"
          onClick={() => navigate(sessionBasePath ? `${sessionBasePath}/menu` : 'menu')}
          className="mt-4 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white"
        >
          Browse menu
        </button>
      </div>
    );
  }

  const displayTotal = orderType === 'delivery' ? total : subtotal;

  return (
    <div className="min-h-screen bg-gray-50 p-4 pb-6">
      <div className="mx-auto max-w-md space-y-4">
        <h1 className="text-xl font-semibold text-gray-900">Cart</h1>

        {error && !(tableInfo && error === 'Failed to load') && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <ul className="space-y-3">
          {cart.map((line, i) => (
            <li
              key={i}
              className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-4 py-3"
            >
              <div>
                <p className="font-medium text-gray-900">{line.name}</p>
                <p className="text-sm text-gray-500">
                  ₹{line.price} × {line.quantity} = ₹{(line.price * line.quantity).toFixed(2)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => updateQty(line, -1)}
                  className="rounded border border-gray-300 px-2 py-1 text-sm"
                  aria-label="Decrease quantity"
                >
                  −
                </button>
                <span className="min-w-[1.5rem] text-center text-sm">{line.quantity}</span>
                <button
                  type="button"
                  onClick={() => updateQty(line, 1)}
                  className="rounded border border-gray-300 px-2 py-1 text-sm"
                  aria-label="Increase quantity"
                >
                  +
                </button>
              </div>
            </li>
          ))}
        </ul>

        {orderType === 'delivery' && (
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <label className="mb-1 block text-sm font-medium text-gray-700">
              Delivery address *
            </label>
            <input
              type="text"
              placeholder="Address"
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Landmark (optional)"
              value={deliveryLandmark}
              onChange={(e) => setDeliveryLandmark(e.target.value)}
              className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            {minOrderValue > 0 && (
              <p className="mt-1 text-xs text-gray-500">Min. order ₹{minOrderValue}</p>
            )}
          </div>
        )}

        {(activeOffers?.length > 0 || appliedOffer) && (
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <label className="mb-1 block text-sm font-medium text-gray-700">Offer code</label>
            {appliedOffer ? (
              <div className="flex items-center justify-between rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
                <span>Applied: {appliedOffer.label}</span>
                <button
                  type="button"
                  onClick={() => { setOfferCode(''); setOfferId(null); }}
                  className="font-medium underline"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Enter code"
                  value={offerInput}
                  onChange={(e) => setOfferInput(e.target.value)}
                  className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    const v = offerInput.trim();
                    if (v) { setOfferCode(v); setOfferId(null); }
                  }}
                  className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white"
                >
                  Apply
                </button>
              </div>
            )}
            {activeOffers?.length > 0 && !appliedOffer && (
              <div className="mt-2 space-y-1">
                <p className="text-xs font-medium text-gray-600">Available offers</p>
                {activeOffers.map((o) => (
                  <div key={o.id} className="flex items-center justify-between rounded border border-gray-100 bg-gray-50 px-2 py-1.5 text-sm">
                    <span className="text-gray-700">{o.label}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (o.code) { setOfferCode(o.code); setOfferId(null); setOfferInput(o.code); }
                        else { setOfferId(o.id); setOfferCode(''); setOfferInput(''); }
                      }}
                      className="text-primary-600 font-medium"
                    >
                      Apply
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <label className="mb-1 block text-sm font-medium text-gray-700">Your name</label>
          <input
            type="text"
            placeholder="Name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <label className="mb-1 mt-2 block text-sm font-medium text-gray-700">Phone</label>
          <input
            type="tel"
            placeholder="Phone"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="flex justify-between text-sm text-gray-600">
          <span>{orderType === 'delivery' && deliveryCharge > 0 ? 'Subtotal' : 'Subtotal'}</span>
          <span>₹{subtotal.toFixed(2)}</span>
        </div>
        {appliedOffer && (
          <div className="flex justify-between text-sm text-green-600">
            <span>Offer ({appliedOffer.label})</span>
            <span>Discount applied at checkout</span>
          </div>
        )}
        {orderType === 'delivery' && deliveryCharge > 0 && (
          <div className="flex justify-between text-sm text-gray-600">
            <span>Delivery</span>
            <span>₹{deliveryCharge.toFixed(2)}</span>
          </div>
        )}
        <div className="flex justify-between text-lg font-semibold text-gray-900">
          <span>Total</span>
          <span>₹{displayTotal.toFixed(2)}{appliedOffer ? ' (before offer)' : ''}</span>
        </div>

        {canPlaceOrder ? (
          <button
            type="button"
            onClick={() => {
              setError('');
              handlePlaceOrder();
            }}
            disabled={!canPlaceDelivery || placing}
            className="w-full rounded-lg bg-primary-600 py-3 font-medium text-white disabled:opacity-50"
          >
            {placing ? 'Placing…' : `Place order – ₹${displayTotal.toFixed(2)}`}
          </button>
        ) : (
          <p className="text-center text-sm text-gray-500">
            Only the person who started the group can place the order.
          </p>
        )}
      </div>
    </div>
  );
}
