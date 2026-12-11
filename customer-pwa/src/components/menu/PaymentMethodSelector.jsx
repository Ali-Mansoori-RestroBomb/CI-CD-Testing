import { useState } from 'react';

const GATEWAY_LABELS = {
  razorpay: 'Razorpay',
  cashfree: 'Cashfree',
  phonepe: 'PhonePe',
  paytm: 'Paytm',
};

const GATEWAY_DESCRIPTIONS = {
  razorpay: 'UPI, Cards, Wallets, Netbanking',
  cashfree: 'UPI, Cards, Wallets, Netbanking',
  phonepe: 'UPI, Cards, Wallets',
  paytm: 'UPI, Paytm Wallet, Cards',
};

/**
 * Bottom sheet for selecting payment method before placing order or paying bill.
 *
 * Props:
 * - paymentConfig: { onlinePaymentsEnabled, gateway, dineInPaymentMode, codEnabled }
 * - orderType: 'dine_in' | 'delivery'
 * - onSelect: (method: 'cash' | 'razorpay' | 'cashfree' | 'phonepe' | 'paytm') => void
 * - onClose: () => void
 * - total: number (order total in rupees)
 */
export default function PaymentMethodSelector({ paymentConfig, orderType, onSelect, onClose, total }) {
  const [selected, setSelected] = useState(null);

  const isDelivery = orderType === 'delivery';
  const showCash = isDelivery ? (paymentConfig?.codEnabled !== false) : true;
  const showOnline = paymentConfig?.onlinePaymentsEnabled && paymentConfig?.gateway;
  const gateway = paymentConfig?.gateway;

  const handleConfirm = () => {
    if (selected) onSelect(selected);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />

      {/* Sheet */}
      <div className="relative w-full max-w-md bg-white rounded-t-2xl p-5 pb-8 animate-slide-up">
        <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-4" />
        <h3 className="text-lg font-semibold text-gray-900 mb-1">How would you like to pay?</h3>
        {total > 0 && (
          <p className="text-sm text-gray-500 mb-4">Total: <span className="font-medium text-gray-900">₹{total.toFixed(2)}</span></p>
        )}

        <div className="space-y-3">
          {/* Cash option */}
          {showCash && (
            <button
              type="button"
              onClick={() => setSelected('cash')}
              className={`w-full flex items-center gap-3 p-4 rounded-xl border-2 transition-all ${
                selected === 'cash'
                  ? 'border-primary-600 bg-primary-50'
                  : 'border-gray-200 bg-white hover:border-gray-300'
              }`}
            >
              <div className="w-10 h-10 rounded-full bg-green-100 flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-green-600" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
                </svg>
              </div>
              <div className="text-left">
                <p className="font-medium text-gray-900">{isDelivery ? 'Cash on Delivery' : 'Pay at Counter'}</p>
                <p className="text-xs text-gray-500">{isDelivery ? 'Pay when you receive your order' : 'Pay with cash or card at the counter'}</p>
              </div>
              {selected === 'cash' && (
                <svg className="w-5 h-5 text-primary-600 ml-auto flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clipRule="evenodd" />
                </svg>
              )}
            </button>
          )}

          {/* Online payment option */}
          {showOnline && (
            <button
              type="button"
              onClick={() => setSelected(gateway)}
              className={`w-full flex items-center gap-3 p-4 rounded-xl border-2 transition-all ${
                selected === gateway
                  ? 'border-primary-600 bg-primary-50'
                  : 'border-gray-200 bg-white hover:border-gray-300'
              }`}
            >
              <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-blue-600" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 1.5H8.25A2.25 2.25 0 006 3.75v16.5a2.25 2.25 0 002.25 2.25h7.5A2.25 2.25 0 0018 20.25V3.75a2.25 2.25 0 00-2.25-2.25H13.5m-3 0V3h3V1.5m-3 0h3m-3 18.75h3" />
                </svg>
              </div>
              <div className="text-left">
                <p className="font-medium text-gray-900">Pay Online</p>
                <p className="text-xs text-gray-500">
                  {GATEWAY_DESCRIPTIONS[gateway] || 'UPI, Cards, Wallets'} via {GATEWAY_LABELS[gateway] || gateway}
                </p>
              </div>
              {selected === gateway && (
                <svg className="w-5 h-5 text-primary-600 ml-auto flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clipRule="evenodd" />
                </svg>
              )}
            </button>
          )}
        </div>

        {/* Confirm button */}
        <button
          type="button"
          onClick={handleConfirm}
          disabled={!selected}
          className={`w-full mt-5 py-3.5 rounded-xl font-semibold text-white transition-all ${
            selected
              ? 'bg-primary-600 active:bg-primary-700'
              : 'bg-gray-300 cursor-not-allowed'
          }`}
        >
          {selected === 'cash' ? (isDelivery ? 'Place Order (COD)' : 'Place Order') : selected ? `Pay ₹${total?.toFixed(2) || '0'}` : 'Select a payment method'}
        </button>
      </div>
    </div>
  );
}
