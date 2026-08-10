import { useState, useEffect, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import { reconcileOrder } from '../../api/orders.js';

/**
 * OrderReconcilePanel — owner/manager "Edit order" panel embedded in
 * OrderDetailDrawer. Lets staff change quantities, remove lines, add new
 * menu items, adjust the manual discount, and add an ad-hoc charge, then
 * saves via POST .../reconcile.
 *
 * Existing lines keep their subdoc `_id`; a removed line is simply omitted
 * from the payload (server soft-voids it); added lines carry `menuItemId` +
 * `quantity` (+ optional `variantKey`) with no `_id`.
 */
export default function OrderReconcilePanel({ restaurantId, order, onCancel, onSaved }) {
  const activeItems = useMemo(
    () => (order.items || []).filter((i) => !i.billAdjustment?.voided),
    [order.items]
  );

  // Existing lines the user can adjust qty on / remove.
  const [lines, setLines] = useState(() =>
    activeItems.map((i) => ({
      _id: i._id,
      // Which round-order this line actually lives on. A dine-in table's rounds are
      // merged into ONE row on the Orders list, so `order.items` can span several order
      // documents while `order._id` is only the first round's. Reconciling everything
      // against that one id meant an item added in a later round could not be touched:
      // the server looks for its _id among the FIRST round's items, does not find it, and
      // silently changes nothing. (Benne Podi #415, 10 Aug: three attempts to remove a
      // ₹150 ice cream from round 2, three no-ops, bill left fully intact.)
      _orderId: i._orderId || order._id,
      menuItemId: i.menuItemId,
      name: i.name,
      price: i.price,
      variant: i.variant,
      variantKey: i.variantKey,
      quantity: i.quantity,
      removed: false,
    }))
  );

  // New lines added in this session (not yet saved).
  const [addedLines, setAddedLines] = useState([]);

  // Add-item picker.
  const [menuItems, setMenuItems] = useState([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [pickedItemId, setPickedItemId] = useState('');
  const [pickedVariantKey, setPickedVariantKey] = useState('');
  const [pickedQty, setPickedQty] = useState(1);

  // Payment method (only for orders already settled with a single, non-gateway tender).
  // Settles record payment.split even for one tender — only >1 lines is a real split.
  const canEditPayment = Boolean(
    order.paymentMethod && !order.payment?.gatewayPaymentId && !(order.payment?.split?.length > 1)
  );
  const [paymentMethod, setPaymentMethod] = useState(order.paymentMethod || '');

  // Adjustments.
  const [discountAmount, setDiscountAmount] = useState(order.manualDiscount?.amount || '');
  // Saved as `name` (the schema has no `reason`); `reason` kept for older records.
  const [discountReason, setDiscountReason] = useState(order.manualDiscount?.name || order.manualDiscount?.reason || '');
  const [chargeName, setChargeName] = useState('');
  const [chargeAmount, setChargeAmount] = useState('');
  const [sendKot, setSendKot] = useState(true);
  const [note, setNote] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    axios
      .get(`/restaurants/${restaurantId}/menu/items`)
      .then((res) => { if (!cancelled) setMenuItems(Array.isArray(res.data) ? res.data : []); })
      .catch(() => { if (!cancelled) setMenuItems([]); })
      .finally(() => { if (!cancelled) setMenuLoading(false); });
    return () => { cancelled = true; };
  }, [restaurantId]);

  const pickedItem = menuItems.find((m) => String(m._id) === String(pickedItemId));

  function updateQty(idx, delta) {
    setLines((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, quantity: Math.max(1, l.quantity + delta) } : l))
    );
  }

  function toggleRemoved(idx) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, removed: !l.removed } : l)));
  }

  function handleAddItem() {
    if (!pickedItem) return;
    let price = Number(pickedItem.price) || 0;
    let variantLabel = '';
    if (pickedVariantKey && Array.isArray(pickedItem.priceVariants)) {
      const v = pickedItem.priceVariants.find((pv) => pv.key === pickedVariantKey);
      if (v) { price = Number(v.price); variantLabel = v.label; }
    }
    setAddedLines((prev) => [
      ...prev,
      {
        key: `${pickedItemId}-${pickedVariantKey}-${Date.now()}`,
        menuItemId: pickedItemId,
        name: pickedItem.name,
        variantKey: pickedVariantKey || undefined,
        variantLabel,
        price,
        quantity: Math.max(1, Number(pickedQty) || 1),
      },
    ]);
    setPickedItemId('');
    setPickedVariantKey('');
    setPickedQty(1);
  }

  function removeAddedLine(key) {
    setAddedLines((prev) => prev.filter((l) => l.key !== key));
  }

  /** Did anything that lives on the bill rather than on a line change? */
  function billFieldsChanged() {
    const before = order.manualDiscount?.amount || '';
    if (String(discountAmount) !== String(before)) return true;
    if (note.trim()) return true;
    if (chargeName.trim() && Number(chargeAmount) > 0) return true;
    if (canEditPayment && paymentMethod && paymentMethod !== order.paymentMethod) return true;
    return false;
  }

  const wire = (l) => ({
    ...(l._id ? { _id: l._id } : {}),
    menuItemId: l.menuItemId,
    quantity: l.quantity,
    ...(l.variantKey ? { variantKey: l.variantKey } : {}),
  });

  /** Round-order ids this bill spans, oldest first (one entry for a single-round bill). */
  const roundIds = useMemo(() => {
    const seen = [];
    for (const l of lines) if (!seen.includes(l._orderId)) seen.push(l._orderId);
    return seen.length ? seen : [order._id];
  }, [lines, order._id]);

  /**
   * The reconcile payload for ONE round-order.
   *
   * The server voids any item of the target order that is absent from `items`, so a round
   * must only ever be sent its OWN lines — send it another round's and it sees its own
   * items missing and voids them. Added lines and bill-level fields ride on the first
   * round, which is the one that owns the bill's discount and charges.
   */
  function buildItemsPayloadFor(orderId) {
    const existing = lines.filter((l) => l._orderId === orderId && !l.removed).map(wire);
    const added = orderId === roundIds[0] ? addedLines.map(wire) : [];
    return [...existing, ...added];
  }

  /**
   * Rounds that actually changed. Reconciling an untouched round is not free — it
   * recomputes the total and can nudge it by a rounding paisa (Benne Podi ORD-1310 went
   * from ₹346.50 to ₹347 on a save that changed nothing else).
   */
  function changedRoundIds() {
    const touched = new Set(
      lines.filter((l, i) => l.removed || l.quantity !== activeItems[i]?.quantity).map((l) => l._orderId),
    );
    if (addedLines.length || billFieldsChanged()) touched.add(roundIds[0]);
    return roundIds.filter((id) => touched.has(id));
  }

  /**
   * Save. A dine-in bill can span several round-orders, so this sends ONE reconcile per
   * round that actually changed, each carrying only its own lines.
   *
   * Sequential, not parallel: the rounds share a session, and the server recomputes the
   * session's totals on each call.
   */
  async function handleSave() {
    setError('');
    setSaving(true);
    try {
      const targets = changedRoundIds();
      if (!targets.length) { onCancel(); return; }

      const amount = Number(discountAmount);
      let last = null;
      let deltaTotal = 0;
      for (const orderId of targets) {
        const isPrimary = orderId === roundIds[0];
        const body = { items: buildItemsPayloadFor(orderId) };
        // Discount, charges, note and tender belong to the bill as a whole — they ride on
        // the first round only, or each round would apply its own copy of the discount.
        if (isPrimary) {
          body.manualDiscount = amount > 0 ? { amount, reason: discountReason.trim() || undefined } : null;
          body.note = note.trim() || undefined;
          if (canEditPayment && paymentMethod && paymentMethod !== order.paymentMethod) {
            body.paymentMethod = paymentMethod;
          }
          if (addedLines.length) body.sendKot = sendKot;
          const newChargeAmt = Number(chargeAmount);
          if (chargeName.trim() && newChargeAmt > 0) {
            body.charges = [
              ...(order.charges || []).map((c) => ({ name: c.name, amount: c.amount })),
              { name: chargeName.trim(), amount: newChargeAmt },
            ];
          }
        }
        const data = await reconcileOrder(restaurantId, orderId, body);
        last = data;
        deltaTotal += Number(data?.delta?.total) || 0;
      }
      onSaved(last?.order, { ...(last?.delta || {}), total: deltaTotal });
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to save changes. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Existing items */}
      <div>
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Items</p>
        <div className="rounded-2xl bg-black/[0.02] divide-y divide-gray-100">
          {lines.map((l, idx) => (
            <div key={l._id || idx} className="flex items-center justify-between gap-2 px-4 py-3">
              <div className={`flex-1 ${l.removed ? 'opacity-40' : ''}`}>
                <p className={`text-sm font-medium ${l.removed ? 'text-gray-400 line-through' : 'text-gray-900'}`}>
                  {l.name}
                </p>
                {l.variant && <p className="text-[12px] text-gray-400">{l.variant}</p>}
                <p className="text-[12px] text-gray-400">₹{l.price} each</p>
              </div>

              {!l.removed && (
                <div className="flex items-center gap-1">
                  <button
                    aria-label="Decrease quantity"
                    onClick={() => updateQty(idx, -1)}
                    disabled={l.quantity <= 1}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.05] text-gray-600 transition hover:bg-black/[0.09] disabled:opacity-30"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                      <path d="M5 12h14" />
                    </svg>
                  </button>
                  <span className="w-6 text-center text-sm font-medium text-gray-800">{l.quantity}</span>
                  <button
                    aria-label="Increase quantity"
                    onClick={() => updateQty(idx, 1)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.05] text-gray-600 transition hover:bg-black/[0.09]"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>
                </div>
              )}

              <button
                aria-label={l.removed ? 'Undo remove' : 'Remove item'}
                onClick={() => toggleRemoved(idx)}
                className={`flex items-center justify-center rounded-full p-2 transition ${
                  l.removed ? 'text-emerald-600 hover:bg-emerald-50' : 'text-gray-400 hover:bg-red-50 hover:text-red-500'
                }`}
                title={l.removed ? 'Undo remove' : 'Remove this item'}
              >
                {l.removed ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 12a9 9 0 1 0 3-6.7M3 12V5m0 7h7" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 18 18 6M6 6l12 12" />
                  </svg>
                )}
              </button>
            </div>
          ))}

          {addedLines.map((l) => (
            <div key={l.key} className="flex items-center justify-between gap-2 px-4 py-3 bg-emerald-50/50">
              <div className="flex-1">
                <p className="text-sm font-medium text-gray-900">
                  {l.quantity}x {l.name}
                </p>
                {l.variantLabel && <p className="text-[12px] text-gray-400">{l.variantLabel}</p>}
                <p className="text-[12px] text-emerald-600">New — ₹{l.price} each</p>
              </div>
              <button
                aria-label="Remove new item"
                onClick={() => removeAddedLine(l.key)}
                className="flex items-center justify-center rounded-full p-2 text-gray-400 transition hover:bg-red-50 hover:text-red-500"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Add item */}
      <div className="rounded-2xl bg-black/[0.02] p-4">
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Add item</p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Menu item"
            value={pickedItemId}
            onChange={(e) => { setPickedItemId(e.target.value); setPickedVariantKey(''); }}
            disabled={menuLoading}
            className="min-w-[10rem] flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-300"
          >
            <option value="">{menuLoading ? 'Loading menu…' : 'Select an item…'}</option>
            {menuItems.map((m) => (
              <option key={m._id} value={m._id}>{m.name} — ₹{m.price}</option>
            ))}
          </select>

          {pickedItem?.priceVariants?.length > 0 && (
            <select
              aria-label="Variant"
              value={pickedVariantKey}
              onChange={(e) => setPickedVariantKey(e.target.value)}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-300"
            >
              <option value="">Default</option>
              {pickedItem.priceVariants.map((v) => (
                <option key={v.key} value={v.key}>{v.label} — ₹{v.price}</option>
              ))}
            </select>
          )}

          <input
            aria-label="Quantity"
            type="number"
            min={1}
            value={pickedQty}
            onChange={(e) => setPickedQty(e.target.value)}
            className="w-16 rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-300"
          />

          <button
            onClick={handleAddItem}
            disabled={!pickedItemId}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gray-900 px-3.5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-40"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            Add
          </button>
        </div>

        {addedLines.length > 0 && (
          <label className="mt-3 flex items-center gap-2 text-[13px] text-gray-600">
            <input
              type="checkbox"
              checked={sendKot}
              onChange={(e) => setSendKot(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-orange-500 focus:ring-orange-400"
            />
            Send added items to kitchen
          </label>
        )}
      </div>

      {/* Payment method */}
      {canEditPayment && (
        <div className="rounded-2xl bg-black/[0.02] p-4">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Payment method</p>
          <div className="flex flex-wrap gap-2">
            {['cash', 'upi', 'card', 'online'].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPaymentMethod(m)}
                className={`rounded-full px-4 py-2 text-[13px] font-medium capitalize transition ${
                  paymentMethod === m
                    ? 'bg-gray-900 text-white'
                    : 'bg-black/[0.05] text-gray-600 hover:bg-black/[0.09]'
                }`}
              >
                {m === 'upi' ? 'UPI' : m}
              </button>
            ))}
          </div>
          {paymentMethod !== order.paymentMethod && (
            <p className="mt-2 text-[12px] text-amber-600">
              Was <span className="font-medium capitalize">{order.paymentMethod === 'upi' ? 'UPI' : order.paymentMethod}</span> — will change on save. Cash register and reports update too.
            </p>
          )}
        </div>
      )}

      {/* Discount + charge */}
      <div className="rounded-2xl bg-black/[0.02] p-4 space-y-3">
        <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">Discount &amp; charges</p>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="discount-amount" className="mb-1 block text-[11px] font-medium text-gray-500">
              Discount amount (₹)
            </label>
            <input
              id="discount-amount"
              type="number"
              min={0}
              value={discountAmount}
              onChange={(e) => setDiscountAmount(e.target.value)}
              placeholder="0"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-300"
            />
          </div>
          <div>
            <label htmlFor="discount-reason" className="mb-1 block text-[11px] font-medium text-gray-500">
              Reason
            </label>
            <input
              id="discount-reason"
              type="text"
              value={discountReason}
              onChange={(e) => setDiscountReason(e.target.value)}
              placeholder="e.g. complimentary"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-300"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="charge-name" className="mb-1 block text-[11px] font-medium text-gray-500">
              Extra charge name
            </label>
            <input
              id="charge-name"
              type="text"
              value={chargeName}
              onChange={(e) => setChargeName(e.target.value)}
              placeholder="e.g. Packaging"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-300"
            />
          </div>
          <div>
            <label htmlFor="charge-amount" className="mb-1 block text-[11px] font-medium text-gray-500">
              Amount (₹)
            </label>
            <input
              id="charge-amount"
              type="number"
              min={0}
              value={chargeAmount}
              onChange={(e) => setChargeAmount(e.target.value)}
              placeholder="0"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-300"
            />
          </div>
        </div>
      </div>

      {/* Note */}
      <div>
        <label htmlFor="reconcile-note" className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-gray-400">
          Note (visible in History)
        </label>
        <textarea
          id="reconcile-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="Why is this order being edited?"
          className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-orange-300"
        />
      </div>

      {error && <p className="text-[13px] font-medium text-red-600">{error}</p>}

      <div className="flex gap-2 border-t border-gray-100 pt-4">
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-full bg-orange-500 px-5 py-2.5 text-[13px] font-semibold text-white shadow-sm transition hover:bg-orange-600 disabled:opacity-50"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <button
          onClick={onCancel}
          disabled={saving}
          className="rounded-full bg-black/[0.05] px-5 py-2.5 text-[13px] font-medium text-gray-600 transition hover:bg-black/[0.09]"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
