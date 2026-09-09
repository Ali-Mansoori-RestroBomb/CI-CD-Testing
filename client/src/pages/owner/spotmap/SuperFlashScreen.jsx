// client/src/pages/owner/spotmap/SuperFlashScreen.jsx
//
// Owns cart state + the persistent cart / Pay handoff for Super Flash POS.
// SuperFlashHome (the grid) is presentational; this is where punching happens,
// mirroring OrderScreen's punchWithPayload/payAndPunch (OrderScreen.jsx:1030-1109)
// exactly — same POST /orders/manual shape, same single atomic call.
import { useState } from 'react';
import axios from '../../../api/axiosInstance.js';
import SuperFlashHome from './SuperFlashHome.jsx';
import SettleSheet from './SettleSheet.jsx';
import { getDeviceId } from '../../../services/offlineDevice.js';

const rupee = (n) => `₹${Number(n || 0)}`;

export default function SuperFlashScreen({
  restaurantId, target = {}, menu = [], categoryColors = {}, presetCharges = [],
  offers = [], restaurant, fastKeys = {}, initialCart = [], onPunched, onBack, onHold,
}) {
  const [cart, setCart] = useState(initialCart);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [skipKot, setSkipKot] = useState(false);
  const [showSettle, setShowSettle] = useState(false);
  const [placing, setPlacing] = useState(false);

  const captureCustomer = restaurant?.settings?.fastPos?.captureCustomer ?? true;
  const itemsTotal = cart.reduce((s, c) => s + (c.price + (c.modifierTotal || 0)) * c.quantity, 0);

  const punch = async (paymentBody) => {
    setPlacing(true);
    try {
      const payload = {
        orderType: 'counter',
        isTakeaway: true,
        // Same shape OrderScreen.jsx:959-980 sends: price is the variant price ONLY
        // (never modifier-inclusive — the server re-resolves selectedModifiers and
        // adds the modifier total itself), and selectedModifiers/variantKey must be
        // forwarded or an ItemPickerSheet-picked line silently loses its add-ons and
        // its size on punch — the order would bill and print short of what was picked.
        items: cart.map((c) => ({
          menuItemId: c.menuItemId,
          quantity: c.quantity,
          price: c.price,
          ...(c.variantKey ? { variantKey: c.variantKey, variantLabel: c.variantLabel } : {}),
          ...(c.selectedModifiers?.length
            ? { selectedModifiers: c.selectedModifiers.map((m) => ({ modifierGroupId: m.modifierGroupId, optionId: m.optionId })) }
            : {}),
        })),
        deviceId: getDeviceId(),
      };
      if (skipKot) payload.skipKot = true;
      if (paymentBody?.paymentMethod) payload.paymentMethod = paymentBody.paymentMethod;
      if (paymentBody?.paymentSplits) payload.paymentSplits = paymentBody.paymentSplits;
      if (customerName.trim()) payload.customerName = customerName.trim();
      if (customerPhone.trim()) payload.customerPhone = customerPhone.trim();
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/manual`, payload);
      setCart([]);
      setCustomerName('');
      setCustomerPhone('');
      setSkipKot(false);
      setShowSettle(false);
      onPunched?.(data);
    } finally {
      setPlacing(false);
    }
  };

  return (
    <div className="flex h-full">
      <div className="flex-1 min-w-0 flex flex-col">
        {captureCustomer && (
          <div className="shrink-0 border-b bg-white px-4 py-2 flex items-center gap-2">
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer name (optional)"
              className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm"
            />
            <input
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Phone (optional)"
              className="w-40 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm"
            />
            <label className="flex items-center gap-1.5 text-xs font-medium text-gray-500 whitespace-nowrap pl-1">
              <input type="checkbox" checked={skipKot} onChange={(e) => setSkipKot(e.target.checked)} className="h-4 w-4 rounded border-gray-300" />
              Skip KOT
            </label>
          </div>
        )}
        <div className="flex-1 min-h-0">
          <SuperFlashHome
            restaurantId={restaurantId}
            restaurant={restaurant}
            menu={menu}
            categoryColors={categoryColors}
            cart={cart}
            onCartChange={setCart}
          />
        </div>
      </div>

      {/* Desktop persistent cart */}
      <div className="hidden md:flex w-80 shrink-0 flex-col border-l bg-white">
        <div className="flex-1 overflow-y-auto p-4">
          <h3 className="mb-3 text-sm font-semibold uppercase text-gray-500">Cart · {cart.length} items</h3>
          {cart.length === 0 ? (
            <p className="text-sm text-gray-400">Cart empty — tap items to add</p>
          ) : cart.map((c, i) => (
            <div key={i} className="flex items-center justify-between text-sm py-1">
              <span className="text-gray-700">{c.name} ×{c.quantity}</span>
              <span className="font-semibold">{rupee(c.price * c.quantity)}</span>
            </div>
          ))}
        </div>
        {cart.length > 0 && (
          <div className="shrink-0 border-t p-4 space-y-3">
            <div className="flex justify-between items-baseline">
              <span className="text-sm font-semibold text-gray-500 uppercase">Total</span>
              <span className="text-2xl font-extrabold text-gray-900">{rupee(itemsTotal)}</span>
            </div>
            <button
              onClick={() => setShowSettle(true)}
              className="w-full rounded-2xl bg-primary-600 py-4 text-lg font-extrabold text-white shadow-md hover:bg-primary-700"
            >
              Pay
            </button>
          </div>
        )}
      </div>

      {/* Mobile persistent bottom bar */}
      {cart.length === 0 ? (
        <div className="md:hidden fixed inset-x-0 bottom-0 border-t bg-white px-4 py-3 text-center text-sm text-gray-500">
          Cart empty — tap items to add
        </div>
      ) : (
        <div className="md:hidden fixed inset-x-0 bottom-0 border-t bg-white px-4 py-2.5 flex items-center gap-3">
          <div className="flex-1">
            <div className="text-[10px] text-gray-400">{cart.length} items</div>
            <div className="text-base font-extrabold text-gray-900">{rupee(itemsTotal)}</div>
          </div>
          <button
            onClick={() => setShowSettle(true)}
            className="rounded-xl bg-primary-600 px-6 py-2.5 text-sm font-extrabold text-white shadow-md"
          >
            Pay
          </button>
        </div>
      )}

      {showSettle && (
        <SettleSheet
          mode="cart"
          restaurantId={restaurantId}
          table={{ tableId: null, tableNumber: target.label || 'Counter' }}
          lineItems={cart.map((c) => ({ name: c.name, quantity: c.quantity, price: c.price + (c.modifierTotal || 0) }))}
          total={itemsTotal}
          discounts={[]}
          offers={offers}
          customerName={customerName || undefined}
          customerPhone={customerPhone || undefined}
          primaryLabel="Pay & punch"
          onConfirm={punch}
          onClose={() => setShowSettle(false)}
        />
      )}
    </div>
  );
}
