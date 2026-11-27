import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import { getUpsellCheckoutSuggestions, trackUpsell, getComboProgress, validateOffer } from '../../api.js';
import ComboProgressBanner from '../../components/menu/ComboProgressBanner.jsx';
import { getItemBadge } from '../../components/menu/UpsellCard.jsx';
import { isValidPhone } from '../../utils/phone.js';
import { customerCaptureRequired, missingCustomerDetails } from '../../utils/customerCapture.js';
import ServingArrangement from '../../components/cart/ServingArrangement.jsx';
import OrderConfirmSheet, { orderDestination } from '../../components/cart/OrderConfirmSheet.jsx';

function PencilIcon({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
    </svg>
  );
}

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
    deliveryPinCode,
    setDeliveryPinCode,
    deliveryCoords,
    setDeliveryCoords,
    deliveryFeeInfo,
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
    instructions,
    setCartInstruction,
    customerNote,
    setCustomerNote,
    courseOverrides,
    setCourseOverrides,
    menu,
    isCounter,
    takeawayEnabled,
    isTakeaway,
    setIsTakeaway,
    upsellConfig,
    setLastCheckoutSuggestions,
  } = ctx;
  const [offerInput, setOfferInput] = useState('');
  const [promoValidating, setPromoValidating] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [validatedDiscount, setValidatedDiscount] = useState(null); // { label, discountAmount }
  /** settings.pwaCustomerCapture === 'mandatory' — no name/number, no order. */
  const captureRequired = customerCaptureRequired(menu?.settings);
  const [customerSectionOpen, setCustomerSectionOpen] = useState(
    captureRequired || (!customerName && !customerPhone)
  );
  // A detail the customer still has to fill before ordering: which box, and why.
  // Shown under that box (red outline + message), and the box is scrolled into
  // view and focused — the old banner sat at the top of the cart while the
  // customer was at the Place order button at the bottom. `seq` changes on
  // every tap so a second tap scrolls back even if the field is unchanged.
  const [fieldError, setFieldError] = useState(null); // { field: 'name'|'phone'|'deliveryPhone', message, seq }
  const nameInputRef = useRef(null);
  const phoneInputRef = useRef(null);
  const deliveryPhoneInputRef = useRef(null);
  const fieldErrorSeqRef = useRef(0);
  const flagField = (field, message) => {
    setError('');
    if (field !== 'deliveryPhone') setCustomerSectionOpen(true);
    fieldErrorSeqRef.current += 1;
    setFieldError({ field, message, seq: fieldErrorSeqRef.current });
  };
  const clearFieldError = (field) => setFieldError((fe) => (fe?.field === field ? null : fe));
  useEffect(() => {
    if (!fieldError) return undefined;
    // After the folded details box has opened and rendered.
    const id = requestAnimationFrame(() => {
      const el = {
        name: nameInputRef.current,
        phone: phoneInputRef.current,
        deliveryPhone: deliveryPhoneInputRef.current,
      }[fieldError.field];
      if (!el) return;
      el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      el.focus?.({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldError?.seq]);
  const invalidProps = (field) => (fieldError?.field === field
    ? { 'aria-invalid': 'true', 'aria-describedby': `cart-${field}-error` }
    : {});
  const inputTone = (field) => (fieldError?.field === field
    ? 'border-red-500 bg-red-50 ring-2 ring-red-200 focus:border-red-500 focus:outline-none focus:ring-red-300'
    : 'border-gray-300');
  const fieldMessage = (field) => (fieldError?.field === field ? (
    <p id={`cart-${field}-error`} role="alert" className="mt-1 flex items-center gap-1 text-xs font-medium text-red-600">
      <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-4.25a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0V6.5a.75.75 0 0 1 .75-.75ZM10 14a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
      </svg>
      {fieldError.message}
    </p>
  ) : null);
  const [checkoutSuggestions, setCheckoutSuggestions] = useState([]);
  const [comboProgress, setComboProgress] = useState([]);
  const [showContinueWithoutComboModal, setShowContinueWithoutComboModal] = useState(false);
  const [dismissedComboIds, setDismissedComboIds] = useState(new Set());
  const checkoutShownTrackedRef = useRef(false);
  const restaurantId = tableInfo?.restaurantId;
  const cartItemIdsKey = useMemo(
    () => cart.map((c) => c.menuItemId?.toString?.() ?? c.menuItemId).filter(Boolean).join(','),
    [cart]
  );
  useEffect(() => {
    if (!restaurantId || cart.length === 0) {
      setCheckoutSuggestions([]);
      setComboProgress([]);
      return;
    }
    const ids = cartItemIdsKey ? cartItemIdsKey.split(',').filter(Boolean) : [];
    if (ids.length === 0) {
      setCheckoutSuggestions([]);
      setComboProgress([]);
      return;
    }
    Promise.all([
      // No upsellConfig = upsell is off for the customer app (server would answer [] anyway).
      upsellConfig ? getUpsellCheckoutSuggestions(restaurantId, ids).catch(() => []) : Promise.resolve([]),
      getComboProgress(restaurantId, ids).catch(() => ({ combos: [] })),
    ]).then(([upsellList, comboData]) => {
      const items = Array.isArray(upsellList) ? upsellList : [];
      setCheckoutSuggestions(items);
      if (items.length > 0 && setLastCheckoutSuggestions) setLastCheckoutSuggestions(items);
      setComboProgress(comboData?.combos || []);
    });
  }, [restaurantId, cartItemIdsKey, cart.length, !!upsellConfig]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!restaurantId || checkoutSuggestions.length === 0 || cart.length === 0 || checkoutShownTrackedRef.current) return;
    checkoutShownTrackedRef.current = true;
    const triggerId = cart[0].menuItemId?.toString?.() ?? cart[0].menuItemId;
    const suggestId = checkoutSuggestions[0]._id ?? checkoutSuggestions[0].menuItemId;
    trackUpsell(restaurantId, {
      type: 'shown',
      triggerItemId: triggerId,
      suggestedItemId: suggestId?.toString?.() ?? suggestId,
      source: 'checkout_upsell',
    });
  }, [restaurantId, checkoutSuggestions.length, cart.length]);
  useEffect(() => {
    if (checkoutSuggestions.length === 0) checkoutShownTrackedRef.current = false;
  }, [checkoutSuggestions.length]);

  const visibleSuggestionCount = useMemo(() => {
    const maxByAggr = upsellConfig?.aggressiveness === 'subtle' ? 3 : upsellConfig?.aggressiveness === 'active' ? 6 : 4;
    return Math.min(checkoutSuggestions.length, maxByAggr);
  }, [checkoutSuggestions.length, upsellConfig?.aggressiveness]);

  const checkoutRowHeading = useMemo(() => {
    const top = checkoutSuggestions[0];
    if (!top) return 'Complete your meal';
    if (top.pairingStrength === 'popular') return 'Popular with your order 🔥';
    if (top.pairingStrength === 'slow_mover' || top.isTodaysSpecial) return "Today's Specials";
    return 'Complete your meal';
  }, [checkoutSuggestions]);

  const appliedOffer = offerId
    ? activeOffers?.find((o) => o.id === offerId)
    : offerCode?.trim()
      ? activeOffers?.find((o) => o.code && o.code.toLowerCase() === offerCode.trim().toLowerCase()) || { label: offerCode.trim() }
      : null;

  const incompleteCombo = useMemo(() => {
    if (!appliedOffer?.id || !Array.isArray(comboProgress) || comboProgress.length === 0) return null;
    const combo = comboProgress.find((c) => String(c.offerId) === String(appliedOffer.id));
    if (!combo || combo.isComplete || !combo.missing?.length) return null;
    return { label: combo.label, missing: combo.missing };
  }, [appliedOffer?.id, comboProgress]);

  // Auto-applied combos: every complete combo in the cart is discounted server-side
  // at checkout (resolveOrderCombos). Preview them here from the server-computed
  // comboProgress. (Overlapping complete combos are a rare edge — the server's
  // greedy disjoint allocation is authoritative; this preview may slightly overstate.)
  const completeCombos = useMemo(
    () => (Array.isArray(comboProgress) ? comboProgress.filter((c) => c.isComplete && (Number(c.savings) || 0) > 0) : []),
    [comboProgress]);
  const comboSavings = useMemo(
    () => completeCombos.reduce((s, c) => s + (Number(c.savings) || 0), 0),
    [completeCombos]);

  // No auto-apply: offers are never prefilled. The customer applies one from the
  // "Available offers" list (only shown as Apply when the cart actually qualifies),
  // and we surface "add ₹X more" / "add items to get the combo" nudges instead.

  // Clear validated discount preview when the applied offer is cleared externally (e.g. autoApply resets).
  useEffect(() => {
    if (!offerCode && !offerId) {
      setValidatedDiscount(null);
      setPromoError('');
    }
  }, [offerCode, offerId]);

  // Build the items array in the shape resolveAppliedOffer expects (same shape createOrder sends).
  const promoItems = useMemo(
    () =>
      cart
        .filter((c) => c.menuItemId)
        .map((c) => ({ menuItemId: c.menuItemId?.toString?.() ?? c.menuItemId, quantity: c.quantity, price: c.price })),
    [cart]
  );

  const handleApplyPromo = useCallback(async () => {
    const code = offerInput.trim();
    if (!code || !restaurantId) return;
    setPromoError('');
    setPromoValidating(true);
    try {
      const result = await validateOffer(restaurantId, {
        code,
        items: promoItems,
        subtotal,
      });
      // Server validated — apply to context state and store discount preview
      setOfferCode(code);
      setOfferId(null);
      setValidatedDiscount({ label: result.label, discountAmount: result.discountAmount });
    } catch (err) {
      const msg = err?.response?.data?.error || err?.message || 'Invalid code';
      setPromoError(msg);
      setValidatedDiscount(null);
    } finally {
      setPromoValidating(false);
    }
  }, [offerInput, restaurantId, promoItems, subtotal, setOfferCode, setOfferId]);

  const handleClearPromo = useCallback(() => {
    setOfferCode('');
    setOfferId(null);
    setOfferInput('');
    setValidatedDiscount(null);
    setPromoError('');
  }, [setOfferCode, setOfferId]);

  const updateQty = (line, delta) => {
    const item = {
      _id: line.menuItemId,
      name: line.name,
      price: line.price,
      imageUrl: line.imageUrl,
    };
    addToCart(item, delta, line.price, line.variantKey, line.variantLabel);
  };

  const displayTotal = orderType === 'delivery' ? total : subtotal;

  // flags.pwaOrderConfirm (9 Teas #14): "Place order" first shows a confirmation
  // sheet; the order is only sent from its "Confirm order". `confirmFor` holds the
  // options the place call will carry (e.g. placeWithoutOffer from the combo prompt).
  const confirmOn = menu?.settings?.pwaOrderConfirm === true;
  const [confirmFor, setConfirmFor] = useState(null);
  const placeNow = (options) => (options ? handlePlaceOrder(undefined, undefined, options) : handlePlaceOrder());
  const requestPlace = (options) => (confirmOn ? setConfirmFor(options || {}) : placeNow(options));

  if (cart.length === 0) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 py-12 text-center">
        <span className="mb-4 text-5xl" aria-hidden>🍽️</span>
        <h2 className="text-lg font-semibold text-gray-900">Nothing here yet</h2>
        <p className="mt-1 text-sm text-gray-500">Browse the menu and add something delicious!</p>
        <button
          type="button"
          onClick={() => navigate(sessionBasePath ? `${sessionBasePath}/menu` : 'menu')}
          className="mt-6 rounded-xl bg-primary-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-primary-700"
        >
          Browse menu
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 pb-40 pt-4" style={{ paddingBottom: 'calc(8rem + env(safe-area-inset-bottom, 0px))' }}>
      <div className="mx-auto max-w-md space-y-4 px-4">
        <h1 className="text-xl font-semibold text-gray-900">Your order</h1>

        {isCounter && takeawayEnabled && (
          <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-3">
            <span className="text-sm font-medium text-gray-700">Order type:</span>
            <div className="flex flex-1 rounded-lg bg-gray-100 p-0.5">
              <button
                type="button"
                onClick={() => setIsTakeaway(false)}
                className={`flex-1 rounded-md py-2 text-sm font-medium ${!isTakeaway ? 'bg-white text-gray-900 shadow' : 'text-gray-600'}`}
              >
                Dine here
              </button>
              <button
                type="button"
                onClick={() => setIsTakeaway(true)}
                className={`flex-1 rounded-md py-2 text-sm font-medium ${isTakeaway ? 'bg-white text-gray-900 shadow' : 'text-gray-600'}`}
              >
                Take away
              </button>
            </div>
          </div>
        )}

        {error && !(tableInfo && error === 'Failed to load') && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {comboProgress.length > 0 && (
          <ComboProgressBanner
            combos={comboProgress}
            dismissedComboIds={dismissedComboIds}
            onUpgradeCombo={(combo) => {
              for (const item of combo.missing) {
                if (item?.id) {
                  const qty = item.requiredQty || 1;
                  addToCart({ _id: item.id, name: item.name }, qty, item.price, undefined, undefined, 'combo_upgrade');
                }
              }
              setOfferId(combo.offerId);
            }}
            onDismissCombo={(offerId) => {
              setDismissedComboIds((prev) => new Set([...prev, offerId]));
            }}
          />
        )}

        <ul className="space-y-3">
          {cart.map((line, i) => {
            const lineTotal = line.price * line.quantity;
            const lineInstructions = instructions[line.menuItemId?.toString?.() ?? line.menuItemId] ?? line.instructions ?? '';
            return (
              <li
                key={i}
                className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
              >
                <div className="flex gap-3">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-gray-100">
                    {line.imageUrl ? (
                      <img src={line.imageUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-orange-50 to-amber-50 text-amber-400">
                        <span className="text-xl">🍽️</span>
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-gray-900">{line.name}{line.variantLabel ? ` (${line.variantLabel})` : ''}</p>
                    <p className="text-sm text-gray-500">
                      ₹{line.price} × {line.quantity}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 rounded-full border border-gray-200 bg-gray-50 px-2 py-1">
                        <button
                          type="button"
                          onClick={() => updateQty(line, -1)}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-gray-600 hover:bg-gray-200 active:scale-95"
                          aria-label="Decrease quantity"
                        >
                          −
                        </button>
                        <span className="min-w-[1.25rem] text-center text-sm font-semibold">{line.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateQty(line, 1)}
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-100 text-primary-700 hover:bg-primary-200 active:scale-95"
                          aria-label="Increase quantity"
                        >
                          +
                        </button>
                      </div>
                      <span className="text-sm font-semibold text-gray-900">= ₹{lineTotal.toFixed(0)}</span>
                    </div>
                    {lineInstructions && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs text-gray-600">
                        <PencilIcon className="h-3.5 w-3.5 shrink-0" />
                        &quot;{lineInstructions}&quot;
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>

        <ServingArrangement
          cart={cart}
          menuItems={menu?.items || []}
          courseOverrides={courseOverrides}
          onCourseChange={setCourseOverrides}
        />

        {orderType === 'delivery' && (
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <label className="mb-1 block text-sm font-medium text-gray-700">Delivery address *</label>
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
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                placeholder="Pin code (6 digits) *"
                value={deliveryPinCode}
                onChange={(e) => setDeliveryPinCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => {
                  if (navigator?.geolocation) {
                    navigator.geolocation.getCurrentPosition(
                      (pos) => setDeliveryCoords([pos.coords.longitude, pos.coords.latitude]),
                      () => {},
                      { enableHighAccuracy: true }
                    );
                  }
                }}
                className="shrink-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700"
              >
                Use location
              </button>
            </div>
            <input
              ref={deliveryPhoneInputRef}
              type="tel"
              placeholder="Phone *"
              aria-label="Delivery phone"
              value={deliveryPhone}
              onChange={(e) => { clearFieldError('deliveryPhone'); setDeliveryPhone(e.target.value); }}
              className={`mt-2 w-full scroll-mt-24 rounded-lg border px-3 py-2 text-sm ${inputTone('deliveryPhone')}`}
              {...invalidProps('deliveryPhone')}
            />
            {fieldMessage('deliveryPhone')}
            {deliveryFeeInfo?.deliverable === true && deliveryFeeInfo?.totalDeliveryFee != null && deliveryFeeInfo.totalDeliveryFee > 0 && (
              <p className="mt-2 text-sm text-gray-600">
                {deliveryFeeInfo.surcharge > 0 ? (
                  <>Delivery: ₹{deliveryFeeInfo.deliveryCharge ?? 0} + ₹{deliveryFeeInfo.surcharge} surcharge = ₹{deliveryFeeInfo.totalDeliveryFee}</>
                ) : (
                  <>Delivery: ₹{deliveryFeeInfo.totalDeliveryFee}</>
                )}
                {deliveryFeeInfo.estimatedMinutes != null && (
                  <span className="ml-1">(~{deliveryFeeInfo.estimatedMinutes} min)</span>
                )}
              </p>
            )}
            {deliveryFeeInfo?.deliverable === false && (
              <p className="mt-2 text-sm text-red-600">{deliveryFeeInfo?.message || 'We don\'t deliver to your area'}</p>
            )}
            {minOrderValue > 0 && (
              <p className="mt-1 text-xs text-gray-500">Min. order ₹{minOrderValue}</p>
            )}
          </div>
        )}

        {/* Promo code row — always visible when cart has items */}
        <div className={`rounded-xl border bg-white p-4 ${appliedOffer ? 'border-dashed border-green-400 bg-green-50/50' : 'border-gray-200'}`}>
          {appliedOffer ? (
            <div>
              <div className="flex items-center justify-between rounded-lg border border-green-200 bg-white px-3 py-2 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  {/* checkmark icon */}
                  <svg className="h-4 w-4 shrink-0 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  <span className="font-medium text-green-800 truncate">{validatedDiscount?.label ?? appliedOffer.label} applied</span>
                </div>
                <button
                  type="button"
                  onClick={handleClearPromo}
                  aria-label="Remove promo code"
                  className="ml-3 shrink-0 flex h-6 w-6 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  {/* × icon */}
                  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              {validatedDiscount?.discountAmount > 0 && (
                <p className="mt-1.5 px-1 text-xs text-green-700">
                  You save ₹{validatedDiscount.discountAmount}
                </p>
              )}
            </div>
          ) : (
            <div>
              <p className="mb-2 text-xs font-medium text-gray-500 uppercase tracking-wide">Have a promo code?</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  placeholder="Enter code"
                  value={offerInput}
                  onChange={(e) => { setOfferInput(e.target.value); setPromoError(''); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleApplyPromo(); }}
                  aria-label="Promo code"
                  className={`flex-1 rounded-lg border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 ${promoError ? 'border-red-400 bg-red-50' : 'border-gray-300'}`}
                />
                <button
                  type="button"
                  onClick={handleApplyPromo}
                  disabled={promoValidating || !offerInput.trim()}
                  className="shrink-0 rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  {promoValidating ? (
                    <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden>
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                    </svg>
                  ) : 'Apply'}
                </button>
              </div>
              {promoError && (
                <p role="alert" className="mt-1.5 flex items-center gap-1 text-xs text-red-600">
                  <svg className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  {promoError}
                </p>
              )}
            </div>
          )}

          {/* Available (no-code) offers */}
          {activeOffers?.length > 0 && !appliedOffer && (
            <div className="mt-3 space-y-1 border-t border-gray-100 pt-3">
              <p className="text-xs font-medium text-gray-500">Available offers</p>
              {activeOffers.map((o) => {
                const minAmt = Number(o.minOrderAmount) || 0;
                const meetsMin = minAmt <= 0 || subtotal >= minAmt;
                const shortfall = minAmt > 0 ? minAmt - subtotal : 0;
                // Combo offers are only applicable when all their items are in the cart.
                const combo = Array.isArray(comboProgress)
                  ? comboProgress.find((c) => String(c.offerId) === String(o.id))
                  : null;
                const comboIncomplete = combo && !combo.isComplete;
                const canApply = meetsMin && !comboIncomplete;
                return (
                  <div key={o.id} className="rounded border border-gray-100 bg-gray-50 px-2 py-1.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-gray-700">{o.label}</span>
                      {canApply ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (o.code) {
                              setOfferInput(o.code);
                              setOfferCode(o.code);
                              setOfferId(null);
                              setValidatedDiscount(null);
                              setPromoError('');
                            } else {
                              setOfferId(o.id);
                              setOfferCode('');
                              setOfferInput('');
                              setValidatedDiscount(null);
                              setPromoError('');
                            }
                          }}
                          className="font-medium text-primary-600"
                        >
                          Apply
                        </button>
                      ) : !meetsMin ? (
                        <span className="text-xs font-medium text-gray-400">Min ₹{minAmt}</span>
                      ) : (
                        <span className="text-xs font-medium text-gray-400">Add items</span>
                      )}
                    </div>
                    {!meetsMin && shortfall > 0 && (
                      <p className="mt-1 text-xs text-amber-700">Add ₹{Math.ceil(shortfall)} more to unlock</p>
                    )}
                    {meetsMin && comboIncomplete && combo.missing?.length > 0 && (
                      <p className="mt-1 text-xs text-amber-700">
                        Add {combo.missing.map((m) => m.name + (m.requiredQty > 1 ? ` ×${m.requiredQty}` : '')).join(', ')} to get this combo
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {(() => {
          if (appliedOffer || !activeOffers?.length) return null;
          const nearOffer = activeOffers
            .filter((o) => {
              const minAmt = Number(o.minOrderAmount) || 0;
              return minAmt > 0 && subtotal < minAmt && subtotal >= minAmt * 0.75;
            })
            .sort((a, b) => (Number(a.minOrderAmount) - subtotal) - (Number(b.minOrderAmount) - subtotal))[0];
          if (!nearOffer) return null;
          const diff = Math.ceil(Number(nearOffer.minOrderAmount) - subtotal);
          return (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <svg className="h-5 w-5 shrink-0 text-amber-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 12v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8" />
                <path d="M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" />
              </svg>
              <span>Add ₹{diff} more to get <strong>{nearOffer.label}</strong></span>
            </div>
          );
        })()}

        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-gray-800">Bill details</h2>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between text-gray-600">
              <span>Item total</span>
              <span>₹{subtotal.toFixed(0)}</span>
            </div>
            {completeCombos.map((c) => (
              <div key={String(c.offerId)} className="flex justify-between text-green-600">
                <span>{c.label}</span>
                <span>- ₹{Number(c.savings).toFixed(0)}</span>
              </div>
            ))}
            {appliedOffer && (
              <div className="flex justify-between text-green-600">
                <span>{validatedDiscount?.label ?? appliedOffer.label}</span>
                <span>
                  {validatedDiscount?.discountAmount > 0
                    ? `- ₹${validatedDiscount.discountAmount}`
                    : 'Applied at checkout'}
                </span>
              </div>
            )}
            {orderType === 'delivery' && deliveryCharge > 0 && (
              deliveryFeeInfo?.surcharge > 0 ? (
                <>
                  <div className="flex justify-between text-gray-600">
                    <span>Delivery (base)</span>
                    <span>₹{(deliveryFeeInfo.deliveryCharge ?? 0).toFixed(0)}</span>
                  </div>
                  <div className="flex justify-between text-gray-600">
                    <span>Distance surcharge</span>
                    <span>₹{(deliveryFeeInfo.surcharge ?? 0).toFixed(0)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between text-gray-600">
                  <span>Delivery</span>
                  <span>₹{deliveryCharge.toFixed(0)}</span>
                </div>
              )
            )}
            <div className="border-t border-gray-200 pt-3">
              <div className="flex justify-between text-lg font-bold text-gray-900">
                <span>To pay</span>
                <span>
                  {validatedDiscount?.discountAmount > 0
                    ? `₹${Math.max(0, displayTotal - comboSavings - validatedDiscount.discountAmount).toFixed(0)}`
                    : `₹${Math.max(0, displayTotal - comboSavings).toFixed(0)}${appliedOffer && !validatedDiscount ? ' (before offer)' : ''}`}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <label htmlFor="order-note" className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-amber-900">
            <span aria-hidden>📝</span> Add a note for the kitchen
          </label>
          <textarea
            id="order-note"
            rows={2}
            maxLength={200}
            placeholder="e.g. no onions, extra spicy, birthday celebration…"
            value={customerNote}
            onChange={(e) => setCustomerNote(e.target.value)}
            className="w-full resize-none rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-gray-800 placeholder-gray-400 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
          />
          {customerNote.length > 160 && (
            <p className="mt-1 text-right text-xs text-amber-700">{200 - customerNote.length} chars left</p>
          )}
        </div>

        {(customerName !== undefined || customerPhone !== undefined) && (
          <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setCustomerSectionOpen((o) => !o)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              <span>Your details{captureRequired ? ' · required' : ''}</span>
              <span className="text-gray-400">{customerSectionOpen ? '▼' : '▶'}</span>
            </button>
            {customerSectionOpen && (
              <div className="border-t border-gray-100 px-4 pb-4 pt-2">
                <label htmlFor="cart-customer-name" className="mb-1 block text-xs font-medium text-gray-600">
                  Name{captureRequired ? ' *' : ''}
                </label>
                <input
                  id="cart-customer-name"
                  ref={nameInputRef}
                  type="text"
                  placeholder="Name"
                  autoComplete="name"
                  value={customerName}
                  onChange={(e) => { clearFieldError('name'); setCustomerName(e.target.value); }}
                  className={`w-full scroll-mt-24 rounded-lg border px-3 py-2 text-sm ${inputTone('name')}`}
                  {...invalidProps('name')}
                />
                {fieldMessage('name')}
                <label htmlFor="cart-customer-phone" className="mb-1 mt-2 block text-xs font-medium text-gray-600">
                  Phone{captureRequired ? ' *' : ''}
                </label>
                <input
                  id="cart-customer-phone"
                  ref={phoneInputRef}
                  type="tel"
                  inputMode="tel"
                  placeholder="Phone"
                  autoComplete="tel"
                  value={customerPhone}
                  onChange={(e) => { clearFieldError('phone'); setCustomerPhone(e.target.value); }}
                  className={`w-full scroll-mt-24 rounded-lg border px-3 py-2 text-sm ${inputTone('phone')}`}
                  {...invalidProps('phone')}
                />
                {fieldMessage('phone')}
              </div>
            )}
          </div>
        )}

        {checkoutSuggestions.length > 0 && (
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-gray-800">{checkoutRowHeading}</h2>
            <div className={`flex gap-3 overflow-x-auto pb-1${visibleSuggestionCount < 3 ? ' justify-center' : ''}`}>
              {checkoutSuggestions.slice(0, (upsellConfig?.aggressiveness === 'subtle' ? 3 : upsellConfig?.aggressiveness === 'active' ? 6 : 4)).map((item) => {
                const badge = getItemBadge(item);
                const orderCountLastHour = item.orderCountLastHour ?? 0;
                return (
                  <div
                    key={item.menuItemId?.toString?.() ?? item.menuItemId}
                    className="flex w-[120px] shrink-0 flex-col overflow-hidden rounded-lg border border-gray-100 bg-gray-50"
                  >
                    <div className="relative aspect-square w-full bg-gray-100">
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-xl">🍽️</div>
                      )}
                      {badge && (
                        <span
                          className={`absolute left-1.5 top-1.5 rounded-full border px-1.5 py-0.5 text-[9px] font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      )}
                    </div>
                    <div className="p-2">
                      <p className="line-clamp-2 text-xs font-medium text-gray-900">{item.name}</p>
                      {orderCountLastHour >= 2 && (
                        <p className="text-[10px] text-gray-500">{orderCountLastHour} this hour</p>
                      )}
                      <p className="text-xs font-semibold text-gray-700">₹{item.price}</p>
                      <button
                        type="button"
                        onClick={() => {
                          if (restaurantId) {
                            const triggerId = cart[0]?.menuItemId?.toString?.() ?? cart[0]?.menuItemId;
                            trackUpsell(restaurantId, {
                              type: 'accepted',
                              triggerItemId: triggerId,
                              suggestedItemId: item._id ?? item.menuItemId,
                              source: 'checkout_upsell',
                            });
                          }
                          addToCart(item, 1, undefined, undefined, undefined, 'checkout_upsell');
                        }}
                        className="mt-1.5 w-full rounded bg-primary-600 px-2 py-1 text-xs font-medium text-white active:scale-95"
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Sticky bottom CTA — above BottomNav (z-20) so it stays clickable */}
      <div
        className="fixed left-0 right-0 z-30 border-t border-gray-200 bg-white/95 p-4 backdrop-blur-md"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)', bottom: 'calc(3.5rem + env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="mx-auto max-w-md">
          {checkoutSuggestions[0] && (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-dashed border-primary-300 bg-primary-50 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                {checkoutSuggestions[0].imageUrl && (
                  <img
                    src={checkoutSuggestions[0].imageUrl}
                    alt=""
                    className="h-10 w-10 shrink-0 rounded-lg object-cover"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-xs text-gray-500">One more thing?</p>
                  <p className="truncate text-sm font-semibold text-gray-900">{checkoutSuggestions[0].name}</p>
                  <p className="text-xs font-medium text-primary-600">₹{checkoutSuggestions[0].price}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (restaurantId) {
                    const triggerId = cart[0]?.menuItemId?.toString?.() ?? cart[0]?.menuItemId;
                    trackUpsell(restaurantId, {
                      type: 'accepted',
                      triggerItemId: triggerId,
                      suggestedItemId: checkoutSuggestions[0]._id ?? checkoutSuggestions[0].menuItemId,
                      source: 'checkout_upsell',
                    });
                  }
                  addToCart(checkoutSuggestions[0], 1, undefined, undefined, undefined, 'checkout_upsell');
                }}
                className="shrink-0 rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white active:scale-95"
              >
                + Add
              </button>
            </div>
          )}
          {(() => {
            const restaurantOpen = menu?.isOpen !== false;
            if (!restaurantOpen) {
              const opensAt = menu?.opensAt ?? null;
              return (
                <>
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    aria-label={`Place order — restaurant is closed${opensAt ? `, opens at ${opensAt}` : ''}`}
                    className="w-full rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 py-3.5 font-semibold text-white shadow-lg opacity-50 cursor-not-allowed"
                  >
                    Place order · ₹{displayTotal.toFixed(0)}
                  </button>
                  <p className="mt-2 text-center text-sm text-amber-800" role="status">
                    We&apos;re closed{opensAt ? ` — opens at ${opensAt}` : ''}
                  </p>
                </>
              );
            }
            if (!canPlaceOrder) {
              return (
                <p className="text-center text-sm text-gray-500">
                  Only the person who started the group can place the order.
                </p>
              );
            }
            return (
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setFieldError(null);
                  // Validate contact numbers before ordering (no OTP, but format must be real).
                  if (deliveryPhone?.trim() && !isValidPhone(deliveryPhone)) {
                    flagField('deliveryPhone', 'Enter a valid 10-digit delivery mobile number.');
                    return;
                  }
                  if (customerPhone?.trim() && !isValidPhone(customerPhone)) {
                    flagField('phone', 'Enter a valid 10-digit mobile number.');
                    return;
                  }
                  // Mandatory capture. A delivery order already carries its own
                  // number, so that one counts — the point is that SOME number
                  // reaches the counter, not which field it was typed into.
                  const missingDetails = missingCustomerDetails({
                    required: captureRequired,
                    name: customerName,
                    phone: customerPhone?.trim() ? customerPhone : deliveryPhone,
                    isValidPhone,
                  });
                  if (missingDetails) {
                    // A delivery order with no number at all: the box to fill is
                    // the delivery phone, which is where that customer types it.
                    const field = missingDetails.field === 'phone' && orderType === 'delivery' && !customerPhone?.trim()
                      ? 'deliveryPhone'
                      : missingDetails.field;
                    flagField(field, missingDetails.message);
                    return;
                  }
                  if (incompleteCombo) {
                    setShowContinueWithoutComboModal(true);
                  } else {
                    requestPlace();
                  }
                }}
                disabled={!canPlaceDelivery || placing}
                className="w-full rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 py-3.5 font-semibold text-white shadow-lg disabled:opacity-50"
              >
                {placing ? 'Placing…' : `Place order · ₹${displayTotal.toFixed(0)}`}
              </button>
            );
          })()}
        </div>
      </div>

      {confirmFor && (
        <OrderConfirmSheet
          lines={cart}
          noteFor={(line) => instructions[line.menuItemId?.toString?.() ?? line.menuItemId] ?? line.instructions ?? ''}
          destination={orderDestination({ orderType, tableInfo, isCounter, isTakeaway })}
          total={displayTotal}
          onBack={() => setConfirmFor(null)}
          onConfirm={() => {
            const opts = confirmFor;
            setConfirmFor(null);
            placeNow(opts?.placeWithoutOffer ? opts : undefined);
          }}
        />
      )}

      {showContinueWithoutComboModal && incompleteCombo && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 safe-area-inset-bottom sm:items-center sm:p-0" role="dialog" aria-modal="true" aria-labelledby="continue-without-combo-title">
          <div className="w-full max-w-md rounded-t-2xl border border-gray-200 bg-white p-5 shadow-xl sm:rounded-2xl">
            <h2 id="continue-without-combo-title" className="text-lg font-semibold text-gray-900">Continue without combo?</h2>
            <p className="mt-2 text-sm text-gray-600">
              You have selected {incompleteCombo.label} but not all items are in the cart. If you place the order now, you&apos;ll pay full price (no combo discount).
            </p>
            <p className="mt-1 text-sm text-gray-500">
              Add: {incompleteCombo.missing.map((m) => m.name + (m.requiredQty > 1 ? ` ×${m.requiredQty}` : '')).join(', ')} to get the combo savings.
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setShowContinueWithoutComboModal(false)}
                className="flex-1 rounded-xl border border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                No, add items
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowContinueWithoutComboModal(false);
                  requestPlace({ placeWithoutOffer: true });
                }}
                disabled={placing}
                className="flex-1 rounded-xl bg-primary-600 px-4 py-3 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
              >
                {placing ? 'Placing…' : 'Yes, continue without combo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
