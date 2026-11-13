/**
 * KioskApp — flow shell for the dedicated kiosk experience
 * (`/r/:restaurantId/kiosk`, see docs/superpowers/specs/2026-07-09-kiosk-mode-design.md).
 *
 * Owns a single-page stage state machine:
 *   attract -> orderType -> menu -> cart -> details -> payment -> token -> attract
 *
 * Order placement reuses the exact same public order call the QR-scan counter
 * flow already uses (`placeOrder()` in `../api.js`, POST /api/v1/orders) —
 * kiosk orders are always placed against the resolved counter table token,
 * with `orderType: 'counter'` + `isTakeaway` distinguishing dine-in vs
 * takeaway (mirrors `CustomerSessionLayout`'s `tableInfo.isCounter` branch).
 *
 * Self-pay places the order (payment_pending), creates a gateway payment order,
 * and then:
 * - Razorpay: opens the Razorpay payment window on this device (`SelfPayCheckout`
 *   sits behind it) — UPI QR first on the wall tablet. Success is verified on the
 *   server; a status poll is the backup for a late or lost webhook.
 * - PhonePe: shows its QR (`SelfPayQr`), or redirects on a phone.
 * Giving up (window closed, timer, "Cancel" / "Pay at counter") asks the server to
 * resolve the order (`abandonSelfPay`): pay-at-counter in "both" mode, cancelled in
 * "Pay now" only mode, or paid if the payment landed after all. Before 2026-10-12
 * a given-up order sat unpaid outside the kitchen while the customer held a token.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, abandonSelfPay, createPaymentOrder, confirmPaymentStatus, verifyPayment, getOrderStatus, getPaymentConfig, getMoodSuggestions, identifyCustomer, getUpsellCheckoutSuggestions, trackUpsell, recordMarketingScan, attachOrderContact, getBestsellers, getCustomerSuggestions, placeOrder } from '../api.js';
import { loadCustomerForRestaurant, saveCustomerForRestaurant } from '../orderStorage.js';
import { debug } from '../debug.js';
import { clearKioskSessionFlag } from '../layouts/KioskSessionLayout.jsx';
import { useIdleReset } from './useIdleReset.js';
import { initialKioskStage, idleEnabled, showExitHotspot, holdsScreen, autoResetSecondsFor, shouldRedirectSelfPay, resolveUsual, cartItemIds, loyaltyPreview, resolveCurated, redeemPreview, effectivePaymentMode, giveUpAction, kioskCheckoutConfig } from './kioskMode.js';
import { recordSelfOrder } from '../layouts/counterWallet.js';
import { savePendingPayment } from '../layouts/pwaPay.js';
import { usePaymentGateway } from '../hooks/usePaymentGateway.js';
import { getOrders, updateOrderStatus } from '../selfOrderWallet.js';
import MyOrders from '../components/menu/MyOrders.jsx';
import MoodSheet from './screens/MoodSheet.jsx';
import UsualSheet from './screens/UsualSheet.jsx';
import { useKioskCart } from './useKioskCart.js';
import { useKioskConfig } from './useKioskConfig.js';
import { useKioskMenu } from './useKioskMenu.js';
import { kioskBillTotals, kioskPresetCharges } from './kioskTotals.js';
import ExitPinOverlay from './ExitPinOverlay.jsx';
import { useKioskScreenLock, releaseKioskScreen } from './useKioskScreenLock.js';
import './kiosk-theme.css';
import AttractScreen from './screens/AttractScreen.jsx';
import OrderTypeScreen from './screens/OrderTypeScreen.jsx';
import MenuScreen from './screens/MenuScreen.jsx';
import ItemSheet from './screens/ItemSheet.jsx';
import CartScreen from './screens/CartScreen.jsx';
import DetailsScreen from './screens/DetailsScreen.jsx';
import PaymentScreen from './screens/PaymentScreen.jsx';
import SelfPayQr from './screens/SelfPayQr.jsx';
import SelfPayCheckout from './screens/SelfPayCheckout.jsx';
import TokenScreen from './screens/TokenScreen.jsx';

const STAGES = ['attract', 'orderType', 'menu', 'cart', 'details', 'payment', 'token'];
const SELF_PAY_TIMEOUT_SECONDS = 180;
const SELF_PAY_POLL_MS = 3000;
/** Razorpay closes its own window after this long (seconds). */
const CHECKOUT_TIMEOUT_SECONDS = 300;
/** Our backstop if the window never reports closing: this much after its own timeout. */
const CHECKOUT_WATCHDOG_GRACE_MS = 15000;
/** "Payment not finished" screen gives up on its own after this long. */
const GIVE_UP_COUNTDOWN_SECONDS = 60;
/** Self-pay phases during which nobody may wipe the kiosk (a payment may be in flight). */
const SELF_PAY_BUSY_PHASES = ['open', 'confirming', 'resolving', 'dismissed'];
const SELF_PAY_IDLE = { active: false, kind: null, phase: null, qrValue: '', paid: false };
const EXIT_LONG_PRESS_MS = 3000;
/** Size of the top-left corner (px) whose 3s hold opens the exit PIN pad. */
const EXIT_CORNER_PX = 64;
const IDLE_RESET_MS = 60000;

function CloseIcon() {
  return (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

/** Finds which modifierGroup a selected add-on option belongs to, on the full menu item. */
function findModifierGroupId(menuItem, optionId) {
  const groups = menuItem?.modifierGroups || [];
  const group = groups.find((g) => (g.options || []).some((opt) => opt.id === optionId));
  return group?.id;
}

/** Builds the payload for the existing public order endpoint from the kiosk cart. */
function buildKioskOrderPayload({ restaurantId, tableToken, orderType, cartItems, customer, menuItemsById, paymentMethod, orderNote, tip, loyaltyRedeemPoints }) {
  const items = (cartItems || []).map((line) => {
    const menuItem = menuItemsById[line.itemId];
    const selectedModifiers = (line.addOns || []).map((addOn) => ({
      modifierGroupId: findModifierGroupId(menuItem, addOn.id),
      optionId: addOn.id,
    }));
    return {
      // `name` is intentionally omitted — the server derives it from the menu
      // item for lines carrying `menuItemId` (matches the existing counter caller).
      menuItemId: line.itemId,
      price: line.price,
      quantity: line.qty,
      variantKey: line.variantKey ?? undefined,
      variantLabel: line.variantLabel ?? undefined,
      selectedModifiers: selectedModifiers.length ? selectedModifiers : undefined,
      instructions: line.instructions?.trim() || undefined,
      source: 'manual',
    };
  });

  return {
    restaurantId,
    orderType: 'counter',
    intake: 'kiosk',
    tableToken,
    isTakeaway: orderType === 'takeaway',
    items,
    customerName: customer?.name?.trim() || undefined,
    customerPhone: customer?.phone?.trim() || undefined,
    customerNote: orderNote?.trim() || undefined,
    tip: tip || undefined,
    paymentMethod,
    loyaltyRedeemPoints: loyaltyRedeemPoints || undefined,
  };
}

export default function KioskApp({ mode = 'tablet' }) {
  const { restaurantId } = useParams();
  const { config, loading: configLoading, error: configError } = useKioskConfig(restaurantId);
  useKioskScreenLock(holdsScreen(mode, config));
  const cart = useKioskCart();

  const [stage, setStage] = useState(() => initialKioskStage(mode));
  const [orderType, setOrderType] = useState(null);
  const [customer, setCustomer] = useState({ name: '', phone: '' });
  const [orderNote, setOrderNote] = useState('');
  const [tip, setTip] = useState(0);
  const [counterTableToken, setCounterTableToken] = useState(null);
  const [counterError, setCounterError] = useState('');
  const [openItem, setOpenItem] = useState(null);
  // "✨ Suggest me" (mood) flow.
  const [showMoodSheet, setShowMoodSheet] = useState(false);
  const [moodSuggestions, setMoodSuggestions] = useState([]);
  const [moodLoading, setMoodLoading] = useState(false);
  // Cart upsell ("You might also like").
  const [upsell, setUpsell] = useState([]);
  // Post-order "Join WhatsApp for offers" opt-in state.
  const [optInDone, setOptInDone] = useState(false);
  // Loyalty magnet: points banked after a no-contact customer adds their number.
  const [pointsClaimed, setPointsClaimed] = useState(false);
  // "↺ Your usual" (reorder) flow — phone kiosk only.
  // Loyalty: a recognized customer's balance (+ redeem params from config) and
  // whether they've toggled "use max" on the cart.
  const [loyalty, setLoyalty] = useState(null); // { points, perPoint, min } | null
  const [redeemOn, setRedeemOn] = useState(false);
  const [usual, setUsual] = useState(null); // last_order_items | null
  const [showUsualSheet, setShowUsualSheet] = useState(false);
  const [usualUnavailable, setUsualUnavailable] = useState(0);
  const [usualPrompt, setUsualPrompt] = useState(false);
  const [usualPhone, setUsualPhone] = useState('');
  const [usualMsg, setUsualMsg] = useState('');
  const [placedOrder, setPlacedOrder] = useState(null);

  const [curated, setCurated] = useState([]); // full menu items — favourites or bestsellers
  const [curatedLabel, setCuratedLabel] = useState('Curated for you');
  // Self-order device wallet ("My orders") — phone (counter-QR) kiosk only; a
  // shared wall tablet has no per-customer device to remember.
  const [showMyOrders, setShowMyOrders] = useState(false);
  const [myOrdersCount, setMyOrdersCount] = useState(0);
  const [orderError, setOrderError] = useState('');
  // kind: 'checkout' (Razorpay window) | 'qr' (PhonePe QR); phase: see SelfPayCheckout.
  const [selfPay, setSelfPay] = useState(SELF_PAY_IDLE);
  const { openCheckout, closeCheckout } = usePaymentGateway();
  const paymentMode = effectivePaymentMode(mode, config);
  const giveUp = giveUpAction(paymentMode);
  // The payment in progress: { orderId, clientToken, gatewayOrderId, gatewayPublicKey, amount, base }.
  const selfPayCtxRef = useRef(null);
  const checkoutWatchdogRef = useRef(null);
  const [exitPinOpen, setExitPinOpen] = useState(false);

  const menu = useKioskMenu(restaurantId, counterTableToken);
  const menuItemsById = useMemo(() => {
    const map = {};
    Object.values(menu.itemsByCategory || {}).forEach((items) => {
      (items || []).forEach((item) => {
        map[item._id] = item;
      });
    });
    return map;
  }, [menu.itemsByCategory]);

  // What the customer actually owes — GST-inclusive, matching the total the server
  // stores on the order. The payment screens used to quote cart.total (pre-tax), so
  // with GST configured they asked for less than the bill came to.
  // Preset charges the server adds to this order by itself ("Packaging 10%" on
  // takeaway) — quoted here so the customer pays what the bill will say.
  const presetCharges = useMemo(
    () => kioskPresetCharges(menu.autoCharges, orderType === 'takeaway', cart.total),
    [menu.autoCharges, orderType, cart.total],
  );

  const payableTotal = useMemo(() => {
    const redeemAmount = redeemOn && loyalty
      ? redeemPreview(loyalty.points, cart.total, loyalty.perPoint, loyalty.min).amount
      : 0;
    return kioskBillTotals({
      subtotal: cart.total, redeemAmount, tip, gstRatePercent: menu.gstRatePercent, charges: presetCharges,
    }).grandTotal;
  }, [cart.total, redeemOn, loyalty, tip, menu.gstRatePercent, presetCharges]);

  // Guards PaymentScreen's auto-invoked onCounter/onSelfPay against firing
  // twice (e.g. React StrictMode's double effect-mount). Reset synchronously
  // when we navigate INTO payment (in the details submit handler / error
  // fallbacks) — NOT in a stage effect, which would run after PaymentScreen's
  // own child effect and re-open the guard, defeating it.
  const paymentFiredRef = useRef(false);

  const selfPayPollRef = useRef(null);
  const stopSelfPayPoll = useCallback(() => {
    if (selfPayPollRef.current) {
      clearInterval(selfPayPollRef.current);
      selfPayPollRef.current = null;
    }
    if (checkoutWatchdogRef.current) {
      clearTimeout(checkoutWatchdogRef.current);
      checkoutWatchdogRef.current = null;
    }
  }, []);
  useEffect(() => () => stopSelfPayPoll(), [stopSelfPayPoll]);

  // Hidden exit gesture: a 3s long-press on the top-left corner hotspot opens
  // the staff-PIN pad. Releasing early cancels the pending timer so a normal
  // tap never triggers it.
  const exitLongPressTimerRef = useRef(null);
  const startExitLongPress = useCallback(() => {
    if (exitLongPressTimerRef.current) return;
    exitLongPressTimerRef.current = setTimeout(() => {
      exitLongPressTimerRef.current = null;
      setExitPinOpen(true);
    }, EXIT_LONG_PRESS_MS);
  }, []);
  const cancelExitLongPress = useCallback(() => {
    if (exitLongPressTimerRef.current) {
      clearTimeout(exitLongPressTimerRef.current);
      exitLongPressTimerRef.current = null;
    }
  }, []);
  useEffect(() => () => cancelExitLongPress(), [cancelExitLongPress]);

  // The corner hold is watched on the WINDOW (capture phase), not on an overlay
  // div. The div sat at z-30 under every in-flow screen's sticky header (z-40),
  // so the hold only ever worked on the attract screen — staff on the menu or
  // order-type screen could not exit (Benne Podi Ahmedabad, 2026-10-02). Raising
  // the div would instead swallow taps on the header's Back arrow, which lives
  // in the same corner. Listening on the window lets a tap reach Back while a
  // 3s hold anywhere in the corner opens the pad, on every screen.
  useEffect(() => {
    if (!showExitHotspot(mode)) return undefined;
    const inCorner = (e) => (e.clientX ?? 0) <= EXIT_CORNER_PX && (e.clientY ?? 0) <= EXIT_CORNER_PX;
    const onDown = (e) => { if (inCorner(e)) startExitLongPress(); };
    const onMove = (e) => { if (exitLongPressTimerRef.current && !inCorner(e)) cancelExitLongPress(); };
    // A touch long-press would otherwise open the browser's callout/selection
    // menu, which cancels the pointer and with it the 3s hold. A locked kiosk
    // has no use for that menu anywhere.
    const onContextMenu = (e) => e.preventDefault();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', cancelExitLongPress, true);
    window.addEventListener('pointercancel', cancelExitLongPress, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', cancelExitLongPress, true);
      window.removeEventListener('pointercancel', cancelExitLongPress, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
    };
  }, [mode, startExitLongPress, cancelExitLongPress]);

  const closeExitPin = useCallback(() => setExitPinOpen(false), []);
  // Correct PIN: clear the (legacy) kiosk sessionStorage flag and hand the
  // tablet back a normal, non-kiosk page — full navigation rather than a
  // route change so nothing in the kiosk state machine can pull it back in.
  const handleExit = useCallback(() => {
    clearKioskSessionFlag();
    setExitPinOpen(false);
    releaseKioskScreen();
    window.location.href = '/';
  }, []);

  // Both Dine-in and Takeaway on offer → the customer can go back and switch.
  const canChangeOrderType = Boolean(config?.orderTypes?.dineIn && config?.orderTypes?.takeaway);
  const orderTypeLabel = orderType === 'takeaway'
    ? 'Takeaway'
    : orderType === 'dine_in' ? (config?.dineInLabel || 'Dine-in') : undefined;

  const goTo = useCallback((nextStage) => {
    if (!STAGES.includes(nextStage)) return;
    setStage(nextStage);
  }, []);

  // Resolve the counter table token once per restaurant — later stages place
  // kiosk orders against it, same context the old KioskSessionLayout resolved
  // before handing off to the counter flow.
  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    setCounterError('');
    (async () => {
      try {
        const res = await api.get(`/public/restaurants/${restaurantId}/resolve-counter`);
        if (cancelled) return;
        setCounterTableToken(res.data?.tableToken || null);
      } catch (err) {
        debug('KioskApp', 'resolve-counter error', err);
        if (!cancelled) setCounterError('Unable to start kiosk');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);

  // Privacy wipe: clears cart/customer/orderType/order state and returns to Attract.
  const resetToAttract = useCallback(() => {
    stopSelfPayPoll();
    closeCheckout();
    selfPayCtxRef.current = null;
    cart.clear();
    setOrderType(null);
    setCustomer({ name: '', phone: '' });
    setOrderNote('');
    setTip(0);
    setOpenItem(null);
    setPlacedOrder(null);
    setOrderError('');
    setSelfPay(SELF_PAY_IDLE);
    setOptInDone(false);
    setPointsClaimed(false);
    setLoyalty(null);
    setRedeemOn(false);
    // Tablet returns to its attract loop; a phone (counter-QR) has no attract
    // screen, so "start over" lands on a fresh order screen instead.
    setStage(initialKioskStage(mode));
  }, [cart, stopSelfPayPoll, closeCheckout, mode]);

  const handleOptIn = useCallback(() => {
    if (!customer?.phone) return;
    recordMarketingScan(restaurantId, { phone: customer.phone, name: customer.name, whatsappOptIn: true, surface: 'kiosk' })
      .then(() => setOptInDone(true))
      .catch(() => {});
  }, [restaurantId, customer]);

  // Loyalty magnet: a customer who skipped their number adds it on the token
  // screen → attach it to the placed order so the points bank on settle.
  const handleClaimPoints = useCallback((phone) => {
    const orderId = placedOrder?.orderId;
    if (!orderId || !phone) return;
    attachOrderContact(restaurantId, orderId, { phone, name: customer?.name })
      .then(() => {
        setCustomer((prev) => ({ ...prev, phone }));
        saveCustomerForRestaurant(restaurantId, { phone, name: customer?.name });
        setPointsClaimed(true);
      })
      .catch(() => {});
  }, [restaurantId, placedOrder, customer]);

  // Idle watchdog: any stage other than Attract is a mid-flow, potentially
  // customer-identifying state (cart contents, name/phone, payment). After
  // IDLE_RESET_MS with no touch/key activity, wipe it and return to Attract
  // for the next customer — Attract itself has nothing to reset from.
  // On the `token` stage both this watchdog and TokenScreen's own countdown
  // target the idempotent `resetToAttract` — a second call after stage is
  // already 'attract' is a no-op, so they never fight. Keep it idempotent if
  // TokenScreen's timer ever changes.
  useIdleReset({
    // Never mid-payment: touches inside the gateway's window do not reach this page,
    // so the watchdog would wipe a customer who is paying. The give-up countdown on
    // "Payment not finished" covers a customer who walked away.
    enabled: idleEnabled(mode, stage) && !(selfPay.active && SELF_PAY_BUSY_PHASES.includes(selfPay.phase)),
    timeoutMs: IDLE_RESET_MS,
    onIdle: resetToAttract,
  });

  const refreshMyOrders = useCallback(() => {
    if (mode === 'phone' && restaurantId) setMyOrdersCount(getOrders(restaurantId).length);
  }, [mode, restaurantId]);
  useEffect(() => { refreshMyOrders(); }, [refreshMyOrders]);

  const fetchMood = useCallback(async (params) => {
    setMoodLoading(true);
    try {
      const res = await getMoodSuggestions(restaurantId, params);
      setMoodSuggestions(Array.isArray(res?.suggestions) ? res.suggestions : []);
    } catch (err) {
      debug('KioskApp', 'mood suggestions failed', err);
      setMoodSuggestions([]);
    } finally {
      setMoodLoading(false);
    }
  }, [restaurantId]);

  // Whole-cart upsell suggestions — fetched on the cart stage; adapts to cart changes.
  const cartIds = useMemo(() => cartItemIds(cart.items), [cart.items]);
  useEffect(() => {
    if (stage !== 'cart' || !restaurantId || cartIds.length === 0) { setUpsell([]); return; }
    let cancelled = false;
    getUpsellCheckoutSuggestions(restaurantId, cartIds, 'kiosk')
      .then((list) => { if (!cancelled) setUpsell(Array.isArray(list) ? list : []); })
      .catch(() => { if (!cancelled) setUpsell([]); });
    return () => { cancelled = true; };
  }, [stage, restaurantId, cartIds]);

  const onAddUpsell = useCallback((menuItemId) => {
    const item = menuItemsById[menuItemId];
    if (item) cart.add(item, { qty: 1 });
    trackUpsell(restaurantId, { type: 'accepted', suggestedItemId: menuItemId, source: 'checkout_upsell' });
  }, [menuItemsById, cart, restaurantId]);

  const addMoodItem = useCallback((menuItemId) => {
    const item = menuItemsById[menuItemId];
    if (!item) return;
    if (item.priceVariants?.length || item.modifierGroups?.length) {
      setShowMoodSheet(false);
      setOpenItem(item); // let the customer customize via ItemSheet
    } else {
      cart.add(item, { qty: 1 });
    }
  }, [menuItemsById, cart]);

  // Turn an identifyCustomer result into the cart's loyalty state (balance +
  // redeem params from kiosk-config). Only when loyalty is enabled.
  const applyLoyaltyFromIdentify = useCallback((res) => {
    if (!config?.loyaltyEnabled) return;
    setLoyalty({
      points: res?.customer?.loyaltyPoints ?? 0,
      perPoint: config?.loyaltyRedeemPerPoint ?? 0,
      min: config?.loyaltyMinRedeem ?? 0,
    });
  }, [config]);

  // Auto-recognize a returning customer from this device (phone kiosk only) so
  // the "Your usual" chip can appear silently with their last order.
  const repeatEnabled = mode === 'phone' && Boolean(config?.repeatCustomerEnabled);
  useEffect(() => {
    if (!repeatEnabled || !restaurantId) return;
    const saved = loadCustomerForRestaurant(restaurantId);
    const phone = (saved?.phone || '').trim();
    if (!phone) return;
    let cancelled = false;
    identifyCustomer(restaurantId, { phone, name: (saved?.name || '').trim() })
      .then((res) => { if (!cancelled) { setUsual(resolveUsual(res)); applyLoyaltyFromIdentify(res); } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [repeatEnabled, restaurantId, applyLoyaltyFromIdentify]);

  // "For you" rail on the mobile kiosk menu: a recognized customer sees their
  // favourites ("Curated for you"), everyone else sees the crowd bestsellers
  // ("Popular here"). Resolved to full menu items so they render as tiles.
  // Keep a live ref to the menu map so the fetch below can resolve picks to full
  // items WITHOUT listing menuItemsById in the effect deps — its identity can
  // change every render, which would re-fire the effect (and setCurated) in a
  // loop. We depend only on the stable `menuLoaded` boolean instead.
  const menuItemsByIdRef = useRef(menuItemsById);
  menuItemsByIdRef.current = menuItemsById;
  const menuLoaded = Object.keys(menuItemsById).length > 0;
  const clearCurated = useCallback(() => setCurated((c) => (c.length ? [] : c)), []);
  useEffect(() => {
    if (mode !== 'phone' || !restaurantId || !menuLoaded) { clearCurated(); return; }
    const saved = loadCustomerForRestaurant(restaurantId);
    const phone = (customer?.phone || saved?.phone || '').trim();
    let cancelled = false;
    (async () => {
      try {
        if (phone) {
          const res = await getCustomerSuggestions(restaurantId, phone);
          const list = resolveCurated(res?.suggestions, menuItemsByIdRef.current);
          if (cancelled) return;
          if (list.length) { setCurated(list); setCuratedLabel('Curated for you'); return; }
        }
        const res = await getBestsellers(restaurantId);
        if (cancelled) return;
        setCurated(resolveCurated(res?.bestsellers, menuItemsByIdRef.current));
        setCuratedLabel('Popular here');
      } catch (err) {
        if (!cancelled) { debug('KioskApp', 'curated fetch failed', err); clearCurated(); }
      }
    })();
    return () => { cancelled = true; };
  }, [mode, restaurantId, menuLoaded, customer?.phone, clearCurated]);

  const usualEnriched = useMemo(() => (usual || []).map((it) => {
    const item = menuItemsById[it.menuItemId];
    return {
      menuItemId: it.menuItemId,
      name: it.name || item?.name,
      quantity: it.quantity ?? it.qty ?? 1,
      price: item?.price,
      imageUrl: item?.imageUrl,
      available: item ? item.isAvailable !== false : false,
    };
  }), [usual, menuItemsById]);

  const addUsualItem = useCallback((menuItemId, qty) => {
    const item = menuItemsById[menuItemId];
    if (item) cart.add(item, { qty: qty || 1 });
  }, [menuItemsById, cart]);

  const addUsualAll = useCallback(() => {
    let missing = 0;
    (usual || []).forEach((it) => {
      const item = menuItemsById[it.menuItemId];
      if (item && item.isAvailable !== false) cart.add(item, { qty: it.quantity ?? it.qty ?? 1 });
      else missing += 1;
    });
    setShowUsualSheet(false);
    goTo('cart');
    void missing;
  }, [usual, menuItemsById, cart, goTo]);

  const onYourUsual = useCallback(() => {
    if (usual) {
      const missing = (usual || []).filter((it) => {
        const item = menuItemsById[it.menuItemId];
        return !item || item.isAvailable === false;
      }).length;
      setUsualUnavailable(missing);
      setShowUsualSheet(true);
    } else {
      setUsualMsg('');
      setUsualPrompt(true);
    }
  }, [usual, menuItemsById]);

  const submitUsualPhone = useCallback(async () => {
    const phone = usualPhone.trim();
    if (phone.length < 10) { setUsualMsg('Enter a valid mobile number.'); return; }
    try {
      const res = await identifyCustomer(restaurantId, { phone });
      // Capture the number + loyalty balance regardless of order history — the
      // same prompt backs the cart's "Add your number" (redeem) entry point.
      saveCustomerForRestaurant(restaurantId, { phone });
      setCustomer((prev) => ({ ...prev, phone }));
      applyLoyaltyFromIdentify(res);
      const items = resolveUsual(res);
      if (items) {
        setUsual(items);
        setUsualPrompt(false);
        const missing = items.filter((it) => {
          const item = menuItemsById[it.menuItemId];
          return !item || item.isAvailable === false;
        }).length;
        setUsualUnavailable(missing);
        setShowUsualSheet(true);
      } else if (config?.loyaltyEnabled && (res?.customer?.loyaltyPoints ?? 0) > 0) {
        // No reorderable history, but they have points — close the prompt; the
        // cart's redeem card now reflects their balance.
        setUsualPrompt(false);
      } else {
        setUsualMsg('No past orders found for that number.');
      }
    } catch {
      setUsualMsg('Could not look that up. Try again.');
    }
  }, [usualPhone, restaurantId, menuItemsById, applyLoyaltyFromIdentify, config]);

  const buildPayload = useCallback(
    (paymentMethod) =>
      buildKioskOrderPayload({
        restaurantId,
        tableToken: counterTableToken,
        orderType,
        cartItems: cart.items,
        customer,
        menuItemsById,
        paymentMethod,
        orderNote,
        tip,
        loyaltyRedeemPoints: redeemOn && loyalty
          ? (redeemPreview(loyalty.points, cart.total, loyalty.perPoint, loyalty.min).points || undefined)
          : undefined,
      }),
    [restaurantId, counterTableToken, orderType, cart.items, cart.total, customer, menuItemsById, orderNote, tip, redeemOn, loyalty]
  );

  const handleCounterPay = useCallback(async () => {
    if (paymentFiredRef.current) return;
    paymentFiredRef.current = true;
    setOrderError('');
    try {
      const order = await placeOrder(buildPayload('cash'));
      if (order?.error) throw new Error(order.error);
      cart.clear();
      if (mode === 'phone') { recordSelfOrder(restaurantId, order); refreshMyOrders(); }
      setPlacedOrder({ orderId: order._id, tokenNumber: order.tokenNumber, total: order.total, paid: false });
      goTo('token');
    } catch (err) {
      debug('KioskApp', 'place order (counter) failed', err);
      setOrderError('Something went wrong placing your order. Please try again.');
      paymentFiredRef.current = false;
      goTo('cart');
    }
  }, [buildPayload, cart, goTo]);

  // Paid — by the window's success + server verify, the status poll, or a give-up
  // that found the payment had landed. Idempotent: any of them may arrive twice.
  const handleSelfPayConfirmed = useCallback(() => {
    stopSelfPayPoll();
    closeCheckout();
    selfPayCtxRef.current = null;
    cart.clear();
    setSelfPay(SELF_PAY_IDLE);
    setPlacedOrder((prev) => {
      if (prev && mode === 'phone' && prev.orderId) {
        updateOrderStatus(restaurantId, prev.orderId, { paymentStatus: 'paid' });
        refreshMyOrders();
      }
      return prev ? { ...prev, paid: true } : prev;
    });
    goTo('token');
  }, [stopSelfPayPoll, closeCheckout, cart, goTo, mode, restaurantId, refreshMyOrders]);
  // The poll interval and the gateway callbacks outlive renders: always call the latest.
  const confirmRef = useRef(handleSelfPayConfirmed);
  confirmRef.current = handleSelfPayConfirmed;

  /** Background "was it paid?" check while a payment is open — the backup for a late webhook. */
  const startSelfPayPoll = useCallback((orderId) => {
    if (selfPayPollRef.current) clearInterval(selfPayPollRef.current);
    selfPayPollRef.current = setInterval(async () => {
      try {
        const res = await confirmPaymentStatus(restaurantId, orderId).catch(() => null);
        if (res?.status === 'paid') confirmRef.current();
      } catch (err) {
        debug('KioskApp', 'self-pay poll failed', err);
      }
    }, SELF_PAY_POLL_MS);
  }, [restaurantId]);

  /** Open (or re-open) the Razorpay window for the payment in progress. */
  const openRazorpayWindow = useCallback(() => {
    const ctx = selfPayCtxRef.current;
    if (!ctx) return;
    setSelfPay((prev) => ({ ...prev, active: true, kind: 'checkout', phase: 'open' }));
    if (checkoutWatchdogRef.current) clearTimeout(checkoutWatchdogRef.current);
    // Razorpay closes its own window at `timeout`; if it never says so, stop waiting.
    checkoutWatchdogRef.current = setTimeout(() => {
      checkoutWatchdogRef.current = null;
      closeCheckout();
      setSelfPay((prev) => (prev.active && prev.phase === 'open' ? { ...prev, phase: 'dismissed' } : prev));
    }, CHECKOUT_TIMEOUT_SECONDS * 1000 + CHECKOUT_WATCHDOG_GRACE_MS);
    openCheckout({
      gateway: 'razorpay',
      gatewayPublicKey: ctx.gatewayPublicKey,
      gatewayOrderId: ctx.gatewayOrderId,
      amount: ctx.amount,
      restaurantName: config?.restaurant?.name,
      customerName: customer?.name,
      customerPhone: customer?.phone,
      checkoutConfig: kioskCheckoutConfig(mode),
      timeout: CHECKOUT_TIMEOUT_SECONDS,
      onSuccess: async ({ gatewayOrderId, gatewayPaymentId, gatewaySignature }) => {
        if (checkoutWatchdogRef.current) { clearTimeout(checkoutWatchdogRef.current); checkoutWatchdogRef.current = null; }
        setSelfPay((prev) => ({ ...prev, phase: 'confirming' }));
        try {
          const res = await verifyPayment(restaurantId, { orderId: ctx.orderId, gatewayOrderId, gatewayPaymentId, gatewaySignature });
          if (res?.paymentStatus === 'paid') confirmRef.current();
        } catch (err) {
          if (err?.response?.status === 409 && err.response.data?.orderStatus === 'cancelled') {
            stopSelfPayPoll();
            selfPayCtxRef.current = null;
            setSelfPay({ ...SELF_PAY_IDLE, active: true, phase: 'staff' });
            return;
          }
          // Razorpay took the money; the webhook or the poll (still running) confirms it.
          debug('KioskApp', 'self-pay verify failed; waiting on the status poll', err);
        }
      },
      // A failed attempt keeps Razorpay's window open for a retry inside it: not a give-up.
      onAttemptFailed: (reason) => debug('KioskApp', 'razorpay attempt failed', reason),
      onFailure: () => {
        if (checkoutWatchdogRef.current) { clearTimeout(checkoutWatchdogRef.current); checkoutWatchdogRef.current = null; }
        setSelfPay((prev) => (prev.active && prev.phase === 'open' ? { ...prev, phase: 'dismissed' } : prev));
      },
    });
  }, [openCheckout, closeCheckout, config, customer, mode, restaurantId, stopSelfPayPoll]);

  /**
   * The customer gave up paying (button, countdown, PhonePe QR timer). The server
   * resolves the order: 'counter' -> token, unpaid; 'cancelled' -> cart is kept for a
   * fresh try; 'paid' -> it landed after all. Nothing is shown as ordered until the
   * server says so.
   */
  const handleSelfPayGiveUp = useCallback(async () => {
    const ctx = selfPayCtxRef.current;
    if (!ctx) return;
    closeCheckout();
    setSelfPay((prev) => ({ ...prev, active: true, phase: 'resolving' }));
    const toCounter = () => {
      stopSelfPayPoll();
      selfPayCtxRef.current = null;
      cart.clear();
      setSelfPay(SELF_PAY_IDLE);
      setPlacedOrder({ ...ctx.base, paid: false });
      goTo('token');
    };
    const toCancelled = () => {
      stopSelfPayPoll();
      selfPayCtxRef.current = null;
      if (mode === 'phone') { updateOrderStatus(restaurantId, ctx.orderId, { status: 'cancelled' }); refreshMyOrders(); }
      setPlacedOrder(null);
      setSelfPay({ ...SELF_PAY_IDLE, active: true, phase: 'cancelled' });
    };
    try {
      const res = await abandonSelfPay(restaurantId, ctx.orderId, giveUp, ctx.clientToken);
      if (res?.status === 'paid') { confirmRef.current(); return; }
      if (res?.status === 'counter') { toCounter(); return; }
      toCancelled();
    } catch (err) {
      debug('KioskApp', 'self-pay give-up failed', err);
      const data = err?.response?.status === 409 ? err.response.data : null;
      // 409: the server already resolved it (an earlier give-up whose answer was
      // lost) or took money it could not match. Show what really happened.
      if (data?.paymentReceived) {
        stopSelfPayPoll();
        selfPayCtxRef.current = null;
        setSelfPay({ ...SELF_PAY_IDLE, active: true, phase: 'staff' });
      } else if (data?.orderStatus === 'cancelled') {
        toCancelled();
      } else if (data?.orderStatus) {
        toCounter();
      } else {
        setSelfPay((prev) => ({ ...prev, phase: 'error' }));
      }
    }
  }, [closeCheckout, restaurantId, giveUp, stopSelfPayPoll, cart, goTo, mode, refreshMyOrders]);

  const handleSelfPayRetry = useCallback(() => {
    if (!selfPayCtxRef.current) return;
    if (selfPay.kind === 'qr') { setSelfPay((prev) => ({ ...prev, phase: 'open' })); return; }
    openRazorpayWindow();
  }, [openRazorpayWindow, selfPay.kind]);

  /** Cancelled / never started: back to the cart, which still holds the items. */
  const handleSelfPayBackToCart = useCallback(() => {
    stopSelfPayPoll();
    selfPayCtxRef.current = null;
    setSelfPay(SELF_PAY_IDLE);
    setPlacedOrder(null);
    paymentFiredRef.current = false;
    goTo('cart');
  }, [stopSelfPayPoll, goTo]);

  const handleSelfPay = useCallback(async () => {
    if (paymentFiredRef.current) return;
    paymentFiredRef.current = true;
    setOrderError('');
    try {
      // The server only routes an order into `payment_pending` (the state our
      // gateway-order/poll branch needs) when `paymentMethod` is the store's
      // REAL gateway string (e.g. 'razorpay'); anything unknown — including a
      // literal 'upi' — is coerced to 'cash'. So resolve the gateway first.
      let paymentConfig = null;
      try {
        paymentConfig = await getPaymentConfig(restaurantId);
      } catch (err) {
        debug('KioskApp', 'self-pay payment-config fetch failed', err);
      }
      const gateway =
        paymentConfig?.onlinePaymentsEnabled && paymentConfig?.gateway
          ? paymentConfig.gateway
          : null;

      const order = await placeOrder(buildPayload(gateway || 'cash'));
      if (order?.error) throw new Error(order.error);
      if (mode === 'phone') { recordSelfOrder(restaurantId, order); refreshMyOrders(); }
      const baseOrder = { orderId: order._id, tokenNumber: order.tokenNumber, total: order.total };

      if (!gateway || order.status !== 'payment_pending') {
        // No online gateway configured (or the store doesn't pre-pay dine-in),
        // so there's nothing to actually collect right now — fall back to
        // pay-at-counter rather than stall the customer on a QR that will
        // never confirm.
        cart.clear();
        setPlacedOrder({ ...baseOrder, paid: false });
        goTo('token');
        return;
      }

      let paymentOrder = null;
      try {
        paymentOrder = await createPaymentOrder(restaurantId, {
          orderId: order._id,
          amount: Math.round((order.total || 0) * 100),
        });
      } catch (err) {
        debug('KioskApp', 'self-pay gateway order failed', err);
      }
      if (!paymentOrder?.gatewayOrderId) {
        // No payment could be started. The order never reaches the kitchen (it is
        // payment_pending; the timeout cron cancels it) — say so, keep the cart.
        setSelfPay({ ...SELF_PAY_IDLE, active: true, phase: 'cancelled', cancelledReason: 'start_failed' });
        return;
      }
      selfPayCtxRef.current = {
        orderId: order._id,
        clientToken: paymentOrder.clientToken,
        gatewayOrderId: paymentOrder.gatewayOrderId,
        gatewayPublicKey: paymentOrder.gatewayPublicKey || paymentConfig?.gatewayPublicKey,
        amount: paymentOrder.amount ?? Math.round((order.total || 0) * 100),
        base: baseOrder,
      };

      // Razorpay: its own payment window, on this device.
      if (gateway === 'razorpay') {
        setPlacedOrder(baseOrder);
        startSelfPayPoll(order._id);
        openRazorpayWindow();
        return;
      }

      // Phone (counter-QR) kiosk: redirect the customer to the gateway's hosted
      // checkout (their own UPI app) instead of showing an on-screen QR — the QR
      // is the shared-tablet pattern. The unpaid order is already in the wallet;
      // /payment/callback reconciles it to PAID on return.
      if (shouldRedirectSelfPay(mode, paymentOrder.redirectUrl)) {
        savePendingPayment({
          restaurantId,
          orderId: order._id,
          orderNumber: order.orderNumber,
          tableToken: counterTableToken,
        });
        cart.clear();
        window.location.href = paymentOrder.redirectUrl;
        return;
      }

      // Redirect/QR gateways (PhonePe v2) return a scannable QR of the checkout URL.
      setPlacedOrder(baseOrder);
      setSelfPay({
        ...SELF_PAY_IDLE,
        active: true,
        kind: 'qr',
        phase: 'open',
        qrValue: `${gateway}:${paymentOrder.gatewayOrderId}`,
        qrDataUrl: paymentOrder.qrDataUrl,
      });
      startSelfPayPoll(order._id);
    } catch (err) {
      debug('KioskApp', 'place order (self-pay) failed', err);
      setOrderError('Something went wrong placing your order. Please try again.');
      paymentFiredRef.current = false;
      goTo('cart');
    }
  }, [buildPayload, cart, goTo, restaurantId, mode, refreshMyOrders, counterTableToken, startSelfPayPoll, openRazorpayWindow]);

  if (configLoading) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-gray-50"
        data-testid="kiosk-loading"
      >
        <p className="text-lg text-gray-500">Loading kiosk…</p>
      </div>
    );
  }

  if (configError || !config?.enabled) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-6"
        data-testid="kiosk-disabled"
      >
        <p className="text-lg font-medium text-gray-600">Kiosk mode isn&apos;t available here.</p>
      </div>
    );
  }

  if (counterError) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-6"
        data-testid="kiosk-error"
      >
        <p className="text-lg font-medium text-red-500">{counterError}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-4 rounded-lg bg-primary-600 px-6 py-3 text-lg font-medium text-white"
        >
          Try Again
        </button>
      </div>
    );
  }

  let content;
  switch (stage) {
    case 'attract':
      content = (
        <AttractScreen
          restaurant={config?.restaurant}
          brandColor={config?.brandColor}
          backgroundImageUrl={config?.backgroundImageUrl}
          onStart={() => goTo('orderType')}
        />
      );
      break;
    case 'orderType':
      content = (
        <div data-testid="kiosk-stage-orderType">
          <OrderTypeScreen
            restaurant={config?.restaurant}
            orderTypes={config?.orderTypes}
            dineInLabel={config?.dineInLabel}
            current={orderType}
            // Came back from the menu to change the type: Back returns there with
            // the cart and the type untouched.
            onBack={orderType ? () => goTo('menu') : undefined}
            onPick={(type) => {
              setOrderType(type);
              goTo('menu');
            }}
          />
        </div>
      );
      break;
    case 'menu':
      content = (
        <>
          <MenuScreen
            restaurant={config?.restaurant}
            categories={menu.categories}
            itemsByCategory={menu.itemsByCategory}
            cart={cart}
            onCustomize={(item) => setOpenItem(item)}
            onQuickAdd={(item) => cart.add(item, { qty: 1 })}
            onViewCart={() => goTo('cart')}
            showSuggestMe={Boolean(config?.moodEnabled)}
            onSuggestMe={() => { setMoodSuggestions([]); setShowMoodSheet(true); }}
            showYourUsual={repeatEnabled}
            onYourUsual={onYourUsual}
            myOrdersCount={mode === 'phone' ? myOrdersCount : 0}
            onMyOrders={mode === 'phone' ? (() => { refreshMyOrders(); setShowMyOrders(true); }) : undefined}
            curatedItems={mode === 'phone' ? curated : []}
            curatedLabel={curatedLabel}
            // Back to "How would you like to enjoy your meal?" — the cart is kept,
            // so a wrong Dine-in/Takeaway tap is a one-tap fix. Only offered when
            // there is a choice to change.
            onBack={canChangeOrderType ? () => goTo('orderType') : undefined}
            orderTypeLabel={canChangeOrderType ? orderTypeLabel : undefined}
          />
          {showMoodSheet && (
            <MoodSheet
              presets={config?.moodPresets || []}
              suggestions={moodSuggestions}
              loading={moodLoading}
              onPick={(mood) => fetchMood({ mood })}
              onCraving={(customMood) => fetchMood({ customMood })}
              onAddItem={addMoodItem}
              onClose={() => setShowMoodSheet(false)}
            />
          )}
          {showUsualSheet && (
            <UsualSheet
              items={usualEnriched}
              onAddItem={addUsualItem}
              onAddAll={addUsualAll}
              onClose={() => setShowUsualSheet(false)}
            />
          )}
          {usualPrompt && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6">
              <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
                <h3 className="text-lg font-semibold text-stone-900">Find your usual</h3>
                <p className="mt-1 text-sm text-stone-500">Enter your mobile number to pull up your last order.</p>
                <input
                  type="tel"
                  inputMode="numeric"
                  value={usualPhone}
                  onChange={(e) => setUsualPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="10-digit mobile"
                  className="mt-3 w-full rounded-xl border border-stone-200 px-3 py-2.5 text-base"
                />
                {usualMsg && <p className="mt-2 text-xs text-amber-600">{usualMsg}</p>}
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => { setUsualPrompt(false); setUsualPhone(''); setUsualMsg(''); }} className="flex-1 rounded-xl border border-stone-200 py-2.5 text-sm font-semibold text-stone-600">
                    Cancel
                  </button>
                  <button type="button" onClick={submitUsualPhone} className="flex-1 rounded-xl bg-primary-600 py-2.5 text-sm font-semibold text-white">
                    Find
                  </button>
                </div>
              </div>
            </div>
          )}
          {openItem && (
            <ItemSheet
              item={openItem}
              onAdd={(payload) => {
                cart.add(openItem, payload);
                setOpenItem(null);
              }}
              onClose={() => setOpenItem(null)}
            />
          )}
        </>
      );
      break;
    case 'cart':
      content = (
        <CartScreen
          restaurant={config?.restaurant}
          cart={cart}
          onQty={(lineId, delta) => {
            const line = cart.items.find((l) => l.lineId === lineId);
            if (!line) return;
            cart.setQty(lineId, line.qty + delta);
          }}
          onRemove={cart.remove}
          onAddMore={() => goTo('menu')}
          onCheckout={() => goTo('details')}
          onBack={() => goTo('menu')}
          onLineNote={cart.setNote}
          orderNote={orderNote}
          onOrderNote={setOrderNote}
          tip={tip}
          onTip={setTip}
          upsellSuggestions={upsell}
          onAddUpsell={onAddUpsell}
          loyalty={loyalty}
          redeemOn={redeemOn}
          onToggleRedeem={setRedeemOn}
          onIdentify={() => { setUsualMsg(''); setUsualPrompt(true); }}
          gstRatePercent={menu.gstRatePercent}
          charges={presetCharges}
        />
      );
      break;
    case 'details':
      content = (
        <DetailsScreen
          restaurant={config?.restaurant}
          askName={config?.askName}
          askPhone={config?.askPhone}
          onSubmit={({ name, phone }) => {
            setCustomer({ name, phone });
            paymentFiredRef.current = false;
            goTo('payment');
          }}
          onBack={() => goTo('cart')}
          onSkip={() => {
            setCustomer({ name: '', phone: '' });
            paymentFiredRef.current = false;
            goTo('payment');
          }}
        />
      );
      break;
    case 'payment':
      if (selfPay.active && selfPay.kind === 'qr' && selfPay.phase === 'open') {
        content = (
          <SelfPayQr
            qrDataUrl={selfPay.qrDataUrl}
            qrValue={selfPay.qrValue}
            amount={payableTotal || placedOrder?.total || 0}
            timeoutSeconds={SELF_PAY_TIMEOUT_SECONDS}
            isPaid={selfPay.paid}
            onPaid={handleSelfPayConfirmed}
            onFallback={handleSelfPayGiveUp}
            fallbackLabel={giveUp === 'counter' ? 'Pay at counter instead' : 'Cancel order'}
          />
        );
      } else if (selfPay.active) {
        content = (
          <SelfPayCheckout
            phase={selfPay.phase}
            amount={placedOrder?.total ?? payableTotal}
            giveUpAction={giveUp}
            countdownSeconds={GIVE_UP_COUNTDOWN_SECONDS}
            cancelledReason={selfPay.cancelledReason}
            onRetry={handleSelfPayRetry}
            onGiveUp={handleSelfPayGiveUp}
            onBackToCart={handleSelfPayBackToCart}
            onDone={resetToAttract}
          />
        );
      } else {
        content = (
          <PaymentScreen
            paymentMode={paymentMode}
            total={payableTotal}
            onCounter={handleCounterPay}
            onSelfPay={handleSelfPay}
          />
        );
      }
      break;
    case 'token':
      content = (
        <TokenScreen
          token={placedOrder?.tokenNumber}
          paid={Boolean(placedOrder?.paid)}
          amount={placedOrder?.total}
          autoResetSeconds={autoResetSecondsFor(mode, config?.autoResetSeconds)}
          onReset={resetToAttract}
          onOrderMore={() => goTo('menu')}
          pointsPreview={config?.loyaltyEnabled ? loyaltyPreview(placedOrder?.total, config?.loyaltyEarnPer100) : 0}
          whatsappPhone={config?.whatsappAlertsEnabled && customer?.phone ? customer.phone : ''}
          optInAvailable={Boolean(config?.marketingOptInEnabled && customer?.phone)}
          optInDone={optInDone}
          onOptIn={handleOptIn}
          hasContact={Boolean(customer?.phone)}
          pointsClaimed={pointsClaimed}
          onClaimPoints={handleClaimPoints}
        />
      );
      break;
    default:
      content = (
        <div
          data-testid={`kiosk-stage-${stage}`}
          className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-6"
        >
          <p className="text-lg text-gray-500">{stage} screen (placeholder)</p>
        </div>
      );
  }

  return (
    <div
      className={[config?.brandColor ? 'kiosk-themed' : '', showExitHotspot(mode) ? 'select-none' : ''].filter(Boolean).join(' ') || undefined}
      style={{
        ...(config?.brandColor ? { '--kiosk-accent': config.brandColor } : {}),
        // No iOS long-press callout on the locked tablet (it cancels the exit hold).
        ...(showExitHotspot(mode) ? { WebkitTouchCallout: 'none' } : {}),
      }}
    >
      {orderError && (
        <div
          data-testid="kiosk-order-error"
          role="alert"
          className="fixed inset-x-4 top-4 z-40 flex items-center justify-between gap-3 rounded-xl bg-danger-600 px-4 py-3 text-sm font-semibold text-white shadow-widget"
        >
          <span>{orderError}</span>
          <button
            type="button"
            onClick={() => setOrderError('')}
            aria-label="Dismiss"
            className="shrink-0"
          >
            <CloseIcon />
          </button>
        </div>
      )}
      {content}
      {mode === 'phone' && showMyOrders && (
        <MyOrders restaurantId={restaurantId} onClose={() => setShowMyOrders(false)} />
      )}
      {showExitHotspot(mode) && (
        <>
          {/* Marks the corner only — the hold itself is watched on the window
              (see the effect above), so this never blocks the Back arrow. */}
          <div
            data-testid="kiosk-exit-hotspot"
            aria-hidden="true"
            className="pointer-events-none fixed left-0 top-0 z-30 h-16 w-16"
          />
          {exitPinOpen && (
            <ExitPinOverlay restaurantId={restaurantId} onExit={handleExit} onClose={closeExitPin} />
          )}
        </>
      )}
    </div>
  );
}
