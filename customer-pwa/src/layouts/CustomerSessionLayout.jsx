import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { computeEffectivePrice, computeBasePrice, canChooseSize } from '@/utils/effectivePrice.js';
import { getCustomerLocation } from '@/utils/customerLocation.js';
import { useParams, useNavigate, useSearchParams, useLocation, Outlet } from 'react-router-dom';
import { api } from '@/api.js';
import {
  resolveTable,
  startTableSession,
  pingTableSession,
  recoverSession,
  getPublicMenu,
  checkDelivery,
  getBestsellers,
  getDishSummary,
  getMoodSuggestions,
  identifyCustomer,
  getCustomerSuggestions,
  menuChat,
  smartMenuSearch,
  requestBill,
  getSessionStatus,
  startGroup,
  getGroupCart,
  joinGroup,
  leaveGroup,
  updateGroupCart,
  placeOrder,
  getOrderStatus,
  createPaymentOrder,
  verifyPayment,
  getUpsellPairings,
  trackUpsell,
  getCustomerHistory,
  callStaffFromTable,
} from '@/api.js';
import { usePaymentGateway } from '../hooks/usePaymentGateway.js';
import {
  saveCurrentOrder,
  loadCurrentOrder,
  loadActiveCounterOrder,
  clearCurrentOrder,
  loadSession,
  addOrderToSession,
  clearSession,
  saveTableSessionId,
  loadTableSessionId,
  wipeTableStateForNewOccupancy,
  saveOwnerToken,
  getOwnerToken,
  clearOwnerToken,
  clearTableSessionId,
  saveCustomerForRestaurant,
  loadCustomerForRestaurant,
  saveLastSession,
  getSavedAddresses,
  saveAddress,
  deleteSavedAddress,
  getDeliveryDraft,
  saveDeliveryDraft,
} from '../orderStorage.js';
import { subscribeOrderStatus, subscribeTableSession, subscribeGroupCart, subscribeTableOrderReady, subscribeMenuAvailability } from '../orderSocket.js';
import { tryRegisterPushForOrder, isPermissionDenied, getIOSFirstStandaloneKey } from '../utils/push.js';
import { isIOS, isStandalone } from '../utils/device.js';
import { isValidPhone } from '../utils/phone.js';
import ReturningCustomerView from '../components/returning/ReturningCustomerView.jsx';
import GoodbyeView from '../components/menu/GoodbyeView.jsx';
import OrderConfirmation from '../components/menu/OrderConfirmation.jsx';
import WaterNudgeBanner from '../components/menu/WaterNudgeBanner.jsx';
import { NotificationPrePermissionModal, NotificationRecoveryBanner } from '../components/NotificationMarketingBanner.jsx';
import ReviewModal from '../components/menu/ReviewModal.jsx';
import ItemDetailSheet from '../components/menu/ItemDetailSheet.jsx';
import CategoryJumpSheet from '../components/menu/CategoryJumpSheet.jsx';
import MenuItemCardSkeleton from '../components/menu/MenuItemCardSkeleton.jsx';
import { CustomerSessionContext } from '../context/CustomerSessionContext.jsx';
import BottomNav from '../components/BottomNav.jsx';
import { debug } from '../debug.js';
import { useWaiterNudge, getCartCategories } from '../hooks/useWaiterNudge.js';
import { notifyOrderReady } from '../utils/readyNotify.js';
import GroupCodeInstructionCollapsible from '../components/menu/GroupCodeInstructionCollapsible.jsx';
import UpsellCard from '../components/menu/UpsellCard.jsx';
import ComboBuilder from '../components/ComboBuilder.jsx';
import TokenScreen from '../components/TokenScreen.jsx';
import { isKioskSession } from './KioskSessionLayout.jsx';
import { recordSelfOrder } from './counterWallet.js';
import MyOrders from '../components/menu/MyOrders.jsx';
import { getOrders } from '../selfOrderWallet.js';
import { resolveSelfOrderPay } from './selfOrderPay.js';
import { resolvePwaPayAction, savePendingPayment } from './pwaPay.js';
import { getLabels } from '../utils/labels.js';
import { resolveMenuItem } from '../utils/resolveMenuItem.js';
import usePullToRefresh from '../hooks/usePullToRefresh.js';
import PullIndicator from '../components/PullIndicator.jsx';
import { customerCaptureRequired, missingCustomerDetails } from '../utils/customerCapture.js';

export default function CustomerSessionLayout({ deliveryOnly: deliveryOnlyProp = false, counterOnly = false }) {
  const { restaurantId, tableToken } = useParams();
  const location = useLocation();
  const deliveryOnly = deliveryOnlyProp || location.pathname.includes('/delivery');
  const isCounterRoute = counterOnly || location.pathname.includes('/counter/');
  const effectiveTableToken = deliveryOnly ? 'delivery' : tableToken;
  const navigate = useNavigate();

  debug('SessionLayout', 'render start', { restaurantId, tableToken, pathname: location.pathname });

  const sessionBasePath =
    restaurantId && effectiveTableToken
      ? deliveryOnly
        ? `/r/${restaurantId}/delivery`
        : isCounterRoute
          ? `/r/${restaurantId}/counter/${effectiveTableToken}`
          : `/r/${restaurantId}/t/${effectiveTableToken}`
      : '';

  useEffect(() => {
    debug('SessionLayout', 'mounted', { restaurantId, tableToken, deliveryOnly });
  }, []);

  const [tableInfo, setTableInfo] = useState(null);
  const [menu, setMenu] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // A failure while OPENING a dine-in table (after the table resolved: starting the
  // session or loading the menu). Kept apart from `error`, which also carries
  // in-session messages, because the old `error && !tableInfo` check skipped every
  // failure after the table resolved and left an empty page (9 Teas, 2026-10-22).
  const [loadError, setLoadError] = useState(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const autoRetriedRef = useRef(false);
  const [cart, setCart] = useState([]);
  const [instructions, setInstructions] = useState({});
  const [customerNote, setCustomerNote] = useState('');
  const [courseOverrides, setCourseOverrides] = useState({});
  // #321/#322: seed from the stored draft so a refresh or a tab change is not
  // destructive. Lazy initialiser — localStorage is read once, on mount.
  const [customerName, setCustomerName] = useState(() => getDeliveryDraft(restaurantId).customerName || '');
  const [customerPhone, setCustomerPhone] = useState(() => getDeliveryDraft(restaurantId).customerPhone || '');
  const [usualHistory, setUsualHistory] = useState(null);
  const [usualLoading, setUsualLoading] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [orderResult, setOrderResult] = useState(null);
  const [orderStatus, setOrderStatus] = useState(null);
  // Self-order device wallet ("My orders" pill on the counter route).
  const [showMyOrders, setShowMyOrders] = useState(false);
  const [myOrdersCount, setMyOrdersCount] = useState(0);
  const [waveProgress, setWaveProgress] = useState(null);
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [complaintView, setComplaintView] = useState(false);
  const [complaintSubmitted, setComplaintSubmitted] = useState(false);
  const [view, setView] = useState('menu');
  const [returningBrain, setReturningBrain] = useState(null);
  const [showReturningCustomer, setShowReturningCustomer] = useState(false);
  const [customer, setCustomer] = useState(null);
  const [welcomeBackName, setWelcomeBackName] = useState('');
  const [customerSuggestions, setCustomerSuggestions] = useState([]);
  const [menuSearchQuery, setMenuSearchQuery] = useState('');
  const [goodbyeRestaurantName, setGoodbyeRestaurantName] = useState('');
  const [goodbyeClosedOnLoad, setGoodbyeClosedOnLoad] = useState(false); // goodbye from a closed start-session, not the socket
  const [sessionOrders, setSessionOrders] = useState([]);
  const [showPrePermissionModal, setShowPrePermissionModal] = useState(false);
  const [pendingPushOrderId, setPendingPushOrderId] = useState(null);
  const [pendingPushRestaurantId, setPendingPushRestaurantId] = useState(null);
  const [showRecoveryBanner, setShowRecoveryBanner] = useState(false);
  const [pushRegisteredOrderIds, setPushRegisteredOrderIds] = useState(() => new Set());
  const [pushModalFromWelcomeStrip, setPushModalFromWelcomeStrip] = useState(false);
  const [showIOSWelcomeStrip, setShowIOSWelcomeStrip] = useState(false);
  const [orderType, setOrderType] = useState(deliveryOnly ? 'delivery' : 'dine_in');
  const [deliveryAddress, setDeliveryAddress] = useState(() => getDeliveryDraft(restaurantId).address || '');
  const [deliveryLandmark, setDeliveryLandmark] = useState(() => getDeliveryDraft(restaurantId).landmark || '');
  const [deliveryPhone, setDeliveryPhone] = useState(() => getDeliveryDraft(restaurantId).phone || '');
  const [deliveryPinCode, setDeliveryPinCode] = useState(() => getDeliveryDraft(restaurantId).pinCode || '');
  const [deliveryCoords, setDeliveryCoords] = useState(() => getDeliveryDraft(restaurantId).coords || null);

  // #321 Bug 3 / #322 Bug 4: write the draft back on every change, so a refresh,
  // a tab change or a reopened PWA finds the details still there. Deliberately
  // separate from `saveAddress`, which is the deliberate "remember this address"
  // list the customer opts into with a tick — this one is never asked for.
  useEffect(() => {
    if (!restaurantId) return;
    saveDeliveryDraft(restaurantId, {
      address: deliveryAddress,
      landmark: deliveryLandmark,
      pinCode: deliveryPinCode,
      phone: deliveryPhone,
      coords: deliveryCoords,
      customerName,
      customerPhone,
    });
  }, [restaurantId, deliveryAddress, deliveryLandmark, deliveryPinCode, deliveryPhone, deliveryCoords, customerName, customerPhone]);
  const [deliveryFeeInfo, setDeliveryFeeInfo] = useState(null);
  const [deliveryCheckLoading, setDeliveryCheckLoading] = useState(false);
  const [saveAddressChecked, setSaveAddressChecked] = useState(false);
  const [isTakeaway, setIsTakeaway] = useState(false);
  const [kioskMode, setKioskMode] = useState(false);
  const [comboTemplates, setComboTemplates] = useState([]);
  const [comboBuilderTemplate, setComboBuilderTemplate] = useState(null);
  const [moodSelected, setMoodSelected] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [vegFilter, setVegFilter] = useState('all');
  /** Published by MenuTab: { categories, jumpTo }. Null on tabs that have no sections. */
  const [categoryJump, setCategoryJump] = useState(null);
  const [categorySheetOpen, setCategorySheetOpen] = useState(false);
  const [dishSummary, setDishSummary] = useState({
    dishSummaries: [],
    restaurantRating: { avgStars: 0, reviewCount: 0 },
  });
  const [reviewModalDish, setReviewModalDish] = useState(null);
  const [selectedItemDetail, setSelectedItemDetail] = useState(null);
  const [detailSheetQty, setDetailSheetQty] = useState(1);
  const [smartBarExpanded, setSmartBarExpanded] = useState(false);
  const [menuChatMessages, setMenuChatMessages] = useState([]);
  const [menuChatLoading, setMenuChatLoading] = useState(false);
  const [menuChatInput, setMenuChatInput] = useState('');
  const [searchResultShownAt, setSearchResultShownAt] = useState(null);
  const [bestsellers, setBestsellers] = useState([]);
  const [smartBarNudge, setSmartBarNudge] = useState(null);
  const [moodDisplayText, setMoodDisplayText] = useState('');
  const [groupId, setGroupId] = useState(null);
  const [joinCode, setJoinCode] = useState('');
  const [joinLink, setJoinLink] = useState('');
  const [isGroupOrder, setIsGroupOrder] = useState(false);
  const [isGroupStarter, setIsGroupStarter] = useState(false);
  const [groupJoinCodeInput, setGroupJoinCodeInput] = useState('');
  const [groupJoinError, setGroupJoinError] = useState('');
  const [groupStarting, setGroupStarting] = useState(false);
  const [groupJoinFromOccupiedLoading, setGroupJoinFromOccupiedLoading] = useState(false);
  const [groupMemberCount, setGroupMemberCount] = useState(1);
  const [tableOccupied, setTableOccupied] = useState(false);
  const [recoverPhone, setRecoverPhone] = useState('');
  const [recoverLoading, setRecoverLoading] = useState(false);
  const [recoverError, setRecoverError] = useState('');
  const [showGroupCodeInput, setShowGroupCodeInput] = useState(false);
  const [tableNotOccupied, setTableNotOccupied] = useState(false);
  const [sessionStartedByMe, setSessionStartedByMe] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [requestBillLoading, setRequestBillLoading] = useState(false);
  const [requestBillSent, setRequestBillSent] = useState(false);
  const [billRequestedAtFromServer, setBillRequestedAtFromServer] = useState(null);
  const [customerBill, setCustomerBill] = useState(null);
  const [requestedAtFromResponse, setRequestedAtFromResponse] = useState(null);
  const [selectedVariantByItem, setSelectedVariantByItem] = useState({});
  const pollRef = useRef(null);
  useEffect(() => {
    try {
      setKioskMode(isKioskSession());
    } catch {
      setKioskMode(false);
    }
  }, []);
  const tableInfoRef = useRef(null); // resolved table, readable from the bootstrap chain
  const sessionSuccessRef = useRef(false); // so we don't set tableOccupied when a parallel request already started
  const upsellShownCountRef = useRef(0);
  const cartRef = useRef(cart);
  const menuRef = useRef(menu);
  const waiterNudgeRef = useRef(null);
  const [upsellSuggestion, setUpsellSuggestion] = useState(null);
  const [postServeToast, setPostServeToast] = useState(null);
  const postServeNudgeFiredRef = useRef(false);
  const [currentOrderFromStorage, setCurrentOrderFromStorage] = useState(null);
  const [currentOrderStatus, setCurrentOrderStatus] = useState(null);
  const [showReadyBanner, setShowReadyBanner] = useState(false);
  const [tableSessionId, setTableSessionId] = useState(null);
  const [staffCallToast, setStaffCallToast] = useState('');
  const [callCooldownUntil, setCallCooldownUntil] = useState({ waiter: 0, assistance: 0 });
  const [, setCallCooldownTick] = useState(0);
  const [tableReadyBanner, setTableReadyBanner] = useState(null);
  const readyNotifiedRef = useRef(false);
  const lastOrderedCartNamesRef = useRef(null);
  const lastOrderIdForUpsellRef = useRef(null);
  const [aiUpsellIds, setAiUpsellIds] = useState([]);
  const [lastCheckoutSuggestions, setLastCheckoutSuggestions] = useState([]);
  const [sessionPaymentStatus, setSessionPaymentStatus] = useState('unpaid');
  const [payingOnline, setPayingOnline] = useState(false);
  const [offerCode, setOfferCode] = useState('');
  const [offerId, setOfferId] = useState(null);
  const { openCheckout: openPaymentCheckout, loading: paymentGatewayLoading } = usePaymentGateway();

  cartRef.current = cart;
  menuRef.current = menu;

  // Reset scroll to top when switching tabs (Menu / Orders / Cart / More) so the new tab always starts at top
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // Pre-fill phone on table-occupied screen from stored customer when available
  const tableOccupiedPrefilledRef = useRef(false);
  useEffect(() => {
    if (!tableOccupied || !tableInfo?.restaurantId || tableOccupiedPrefilledRef.current) return;
    const stored = loadCustomerForRestaurant(tableInfo.restaurantId);
    if (stored?.phone) {
      setRecoverPhone(stored.phone);
      tableOccupiedPrefilledRef.current = true;
    }
  }, [tableOccupied, tableInfo?.restaurantId]);

  // Check delivery when pin code is complete (6 digits) — debounced
  const deliveryCheckTimeoutRef = useRef(null);
  useEffect(() => {
    if (orderType !== 'delivery' && !deliveryOnly) return;
    const pin = String(deliveryPinCode || '').trim();
    if (pin.length !== 6 || !restaurantId) {
      setDeliveryFeeInfo(null);
      return;
    }
    if (deliveryCheckTimeoutRef.current) clearTimeout(deliveryCheckTimeoutRef.current);
    deliveryCheckTimeoutRef.current = setTimeout(() => {
      setDeliveryCheckLoading(true);
      checkDelivery(restaurantId, {
        pinCode: pin,
        lat: deliveryCoords?.[1],
        lng: deliveryCoords?.[0],
      })
        .then((data) => setDeliveryFeeInfo(data))
        .catch(() => setDeliveryFeeInfo({ deliverable: false, message: 'Unable to check delivery area' }))
        .finally(() => {
          setDeliveryCheckLoading(false);
          deliveryCheckTimeoutRef.current = null;
        });
    }, 400);
    return () => {
      if (deliveryCheckTimeoutRef.current) clearTimeout(deliveryCheckTimeoutRef.current);
    };
  }, [restaurantId, deliveryPinCode, deliveryCoords, orderType, deliveryOnly]);

  // The one place the order's live status is fetched. Extracted from the 12s poll
  // below rather than written twice: the pull gesture must go through exactly the path
  // the poll already uses, or "is my order ready yet?" gets two answers that can drift.
  //
  // Until this existed, orderStatus moved only on a socket event or the poll's own
  // tick — so on the live tracking screen, the spec's headline example, a pull
  // refetched the bill and the menu and left the one number the diner is watching
  // untouched for up to 12 seconds.
  const refreshOrderStatus = useCallback(() => {
    const orderNumber = orderResult?.orderNumber;
    const rid = orderResult?.restaurantId;
    const tok = orderResult?.tableToken;
    if (!orderNumber || !rid) return Promise.resolve();
    return getOrderStatus(orderNumber, rid)
      .then((data) => {
        setOrderStatus(data.status);
        if (data.status === 'cancelled') {
          clearCurrentOrder(rid, tok);
          setOrderResult(null);
        } else if (data.status === 'rejected') {
          // Keep the order on screen so the declined view can show why (#311).
          setOrderResult((prev) => (prev ? { ...prev, status: 'rejected', captainNote: data.captainNote ?? prev.captainNote } : prev));
        } else if (data.estimatedTime != null) {
          setOrderResult((prev) => (prev ? { ...prev, estimatedTime: data.estimatedTime } : prev));
        }
      })
      .catch(() => {});
  }, [orderResult?.orderNumber, orderResult?.restaurantId, orderResult?.tableToken]);

  const refreshCustomerBill = useCallback(() => {
    if (!tableInfo?.restaurantId || !effectiveTableToken) return Promise.resolve();
    return getSessionStatus(tableInfo.restaurantId, effectiveTableToken, { includeCustomerBill: true })
      .then((data) => {
        setBillRequestedAtFromServer(data?.billRequestedAt ?? null);
        if (data?.sessionPaymentStatus) setSessionPaymentStatus(data.sessionPaymentStatus);
        setCustomerBill(data?.customerBill ?? null);
      })
      .catch(() => {});
  }, [tableInfo?.restaurantId, effectiveTableToken]);

  // Same fetch + merge as the subscribeMenuAvailability socket handler below — extracted
  // so both the socket push and the pull-to-refresh gesture share one code path instead
  // of two copies of "getPublicMenu then merge items into menu" drifting apart.
  const refreshMenuAvailability = useCallback(() => {
    const rid = tableInfo?.restaurantId;
    if (!rid) return Promise.resolve();
    return getPublicMenu(rid)
      .then((data) => {
        if (data?.items) setMenu((prev) => (prev ? { ...prev, items: data.items } : data));
      })
      .catch(() => {});
  }, [tableInfo?.restaurantId]);

  // All three already catch their own network errors internally (each screen renders
  // its own error state; the gesture must not invent a second one) — allSettled here is
  // belt-and-braces so that even if one of them is ever refactored to reject, the others
  // still finish before the indicator settles, instead of Promise.all short-circuiting
  // on the first rejection.
  //
  // refreshOrderStatus is in the list because the live order-tracking screen shows
  // nothing else: its bill is not on screen and its menu is not on screen. Each of the
  // three is a no-op when its own screen isn't up, so this stays one callback rather
  // than a per-branch set.
  const pull = usePullToRefresh(
    useCallback(
      () => Promise.allSettled([refreshCustomerBill(), refreshMenuAvailability(), refreshOrderStatus()]),
      [refreshCustomerBill, refreshMenuAvailability, refreshOrderStatus]
    )
  );

  // When on Orders/Bill view, fetch session status + authoritative bill (discounts / voids)
  useEffect(() => {
    if (!location.pathname.endsWith('/orders') || !tableInfo?.restaurantId || !effectiveTableToken) {
      setCustomerBill(null);
      return;
    }
    refreshCustomerBill();
  }, [location.pathname, tableInfo?.restaurantId, effectiveTableToken, refreshCustomerBill]);

  const tablePriceZone =
    tableInfo?.isAc === true ? 'ac' : tableInfo?.isAc === false ? 'non_ac' : null;
  // New-model zone (binary: 'ac' | null — non-AC is null / base)
  const tableZone = tableInfo?.isAc === true ? 'ac' : null;
  const globalZoneCfg = menu?.settings?.zonePricing;

  const showVariantSelector = tablePriceZone == null;
  // Sizes are the customer's choice at every table; only legacy AC / non-AC
  // "variants" are hidden at a zoned table (the table picks those).
  const getShowVariantSelectorForItem = (item) => canChooseSize(item, tablePriceZone, { deliveryOnly });

  const getEffectivePrice = (item) => {
    const sel = selectedVariantByItem[item?._id?.toString?.() ?? item?._id] ?? null;
    // For legacy items: effectiveZone can be 'non_ac'; pass tablePriceZone for legacy lookup.
    const legacyZone = tablePriceZone ?? (deliveryOnly && item?.variantType === 'zone' ? 'non_ac' : null);
    return computeEffectivePrice(item, tableZone, globalZoneCfg, sel, legacyZone);
  };

  /** One size's price on this table — the AC price of that size at an AC table. */
  const getVariantPrice = (item, variant) => {
    const legacyZone = tablePriceZone ?? (deliveryOnly && item?.variantType === 'zone' ? 'non_ac' : null);
    return computeEffectivePrice(item, tableZone, globalZoneCfg, variant, legacyZone);
  };

  /** Zone-resolved price WITHOUT the happy-hour offerPrice overlay — used for strikethrough display. */
  const getBasePrice = (item) => {
    const sel = selectedVariantByItem[item?._id?.toString?.() ?? item?._id] ?? null;
    const legacyZone = tablePriceZone ?? (deliveryOnly && item?.variantType === 'zone' ? 'non_ac' : null);
    return computeBasePrice(item, tableZone, globalZoneCfg, sel, legacyZone);
  };

  const getEffectiveZoneForItem = (item) =>
    tablePriceZone ?? (deliveryOnly && item?.variantType === 'zone' ? 'non_ac' : null);

  const addToCart = (rawItem, qty = 1, explicitPrice, variantKey, variantLabel, source, selectedModifiers) => {
    // Upsell suggestions arrive as { menuItemId, name, price } with no _id; resolve
    // every add to the real menu item so the line always carries its menuItemId
    // (and its zone/variant data). See utils/resolveMenuItem.js (#310).
    const item = resolveMenuItem(rawItem, menuRef.current?.items);
    if (!item) {
      debug('cart', 'addToCart: dropped an item with no menu item id', rawItem);
      return;
    }
    let price = explicitPrice != null ? explicitPrice : getEffectivePrice(item);
    const mods = Array.isArray(selectedModifiers) ? selectedModifiers : [];
    const modifierTotal = mods.reduce((s, m) => s + (Number(m.priceAdjust) || 0), 0);
    price += modifierTotal;
    const id = item._id?.toString?.() ?? item._id;
    const effZone = getEffectiveZoneForItem(item);
    const resolvedVariantKey = variantKey ?? (effZone === 'ac' ? 'ac' : effZone === 'non_ac' ? 'non_ac' : null) ?? selectedVariantByItem[id]?.key ?? null;
    const resolvedVariantLabel = variantLabel ?? (effZone === 'ac' ? 'AC' : effZone === 'non_ac' ? 'Non-AC' : null) ?? selectedVariantByItem[id]?.label ?? null;
    const modsKey = mods.length ? JSON.stringify(mods.map((m) => ({ g: m.modifierGroupId, o: m.optionId }).sort((a, b) => (a.g || '').localeCompare(b.g || '')))) : '';
    const buildNextCart = (prev) => {
      const next = [...prev];
      const idx = next.findIndex(
        (c) =>
          (c.menuItemId?.toString?.() ?? c.menuItemId) === id &&
          (c.variantKey ?? null) === (resolvedVariantKey ?? null) &&
          (c._modsKey ?? '') === modsKey
      );
      if (idx >= 0) {
        next[idx].quantity += qty;
        if (next[idx].quantity <= 0) next.splice(idx, 1);
      } else if (qty > 0) {
        next.push({
          menuItemId: item._id,
          name: item.name,
          price,
          quantity: qty,
          imageUrl: item.imageUrl,
          variantKey: resolvedVariantKey ?? undefined,
          variantLabel: resolvedVariantLabel ?? undefined,
          selectedModifiers: mods.length ? mods : undefined,
          _modsKey: modsKey || undefined,
          source: source ?? undefined,
        });
      }
      return next;
    };
    if (isGroupOrder && groupId && tableInfo?.restaurantId) {
      const nextCart = buildNextCart(cart).map((c) => ({
        ...c,
        instructions: instructions[c.menuItemId] ?? c.instructions,
      }));
      updateGroupCart(tableInfo.restaurantId, groupId, nextCart)
        .then((data) => setCart(data.items || []))
        .catch(() => {});
      return;
    }
    setCart((prev) => {
      const next = buildNextCart(prev);
      const hadItem = prev.some(
        (c) =>
          (c.menuItemId?.toString?.() ?? c.menuItemId) === id &&
          (c.variantKey ?? null) === (resolvedVariantKey ?? null) &&
          (c._modsKey ?? '') === modsKey
      );
      // No `menu.upsell` = Settings → Upsell is off for the customer app: no pairing card.
      const aggressiveness = menu?.upsell?.aggressiveness ?? 'moderate';
      const maxUpsellShows = !menu?.upsell ? 0 : aggressiveness === 'subtle' ? 0 : aggressiveness === 'active' ? 3 : 2;
      if (
        !isCounterRoute &&
        !hadItem &&
        qty > 0 &&
        tableInfo?.restaurantId &&
        maxUpsellShows > 0 &&
        upsellShownCountRef.current < maxUpsellShows
      ) {
        const applySuggestions = (suggestions, cartOverride) => {
          if (!Array.isArray(suggestions) || suggestions.length === 0 || upsellShownCountRef.current >= maxUpsellShows) return;
          const currentCart = cartOverride ?? cartRef.current ?? [];
          const menuItems = menuRef.current?.items ?? [];
          const cartCourseOrders = new Set(
            currentCart.flatMap((c) => {
              const fullItem = menuItems.find((i) => (i._id?.toString?.() ?? i._id) === (c.menuItemId?.toString?.() ?? c.menuItemId));
              return fullItem?.courseOrder != null ? [fullItem.courseOrder] : [];
            })
          );
          const filtered = suggestions.filter((s) => {
            if (s.courseOrder == null) return true;
            const countInCart = currentCart.filter((c) => {
              const fi = menuItems.find((i) => (i._id?.toString?.() ?? i._id) === (c.menuItemId?.toString?.() ?? c.menuItemId));
              return fi?.courseOrder === s.courseOrder;
            }).length;
            return countInCart < 2;
          });
          if (filtered.length > 0) {
            upsellShownCountRef.current += 1;
            setUpsellSuggestion({ triggerItemName: item.name, triggerItemId: id, suggestions: filtered });
          }
        };

        Promise.resolve().then(() =>
          getUpsellPairings(tableInfo.restaurantId, id).then((suggestions) => {
            applySuggestions(suggestions, next);
            // Dismiss waiter nudge so upsell card is visible
            if (waiterNudgeRef.current) waiterDismiss();
          }).catch(() => {})
        );
      }
      return next;
    });
  };

  const addComboTemplateToCart = useCallback((payload) => {
    setCart((prev) => [
      ...prev,
      {
        _cartKey: `combo_${payload.comboTemplateId}_${Date.now()}`,
        comboTemplateId: payload.comboTemplateId,
        name: payload.name,
        price: payload.price,
        quantity: 1,
        comboSelections: payload.comboSelections,
      },
    ]);
    setComboBuilderTemplate(null);
  }, []);

  useEffect(() => {
    if (upsellSuggestion && tableInfo?.restaurantId && upsellSuggestion.triggerItemId) {
      trackUpsell(tableInfo.restaurantId, {
        type: 'shown',
        triggerItemId: upsellSuggestion.triggerItemId,
        suggestedItemId: upsellSuggestion.suggestions?.[0]?._id ?? upsellSuggestion.suggestions?.[0]?.menuItemId,
        source: 'pairing',
      });
    }
  }, [upsellSuggestion?.triggerItemId, tableInfo?.restaurantId]);

  const setCartInstruction = (menuItemId, text) => {
    setInstructions((p) => ({ ...p, [menuItemId]: text }));
  };

  const subtotal = cart.reduce((sum, c) => sum + c.price * c.quantity, 0);
  const deliveryCharge =
    orderType === 'delivery'
      ? deliveryFeeInfo?.totalDeliveryFee ?? (menu?.deliveryCharge ? Number(menu.deliveryCharge) : 0)
      : 0;
  const minOrderValue =
    orderType === 'delivery' && menu?.minOrderValue ? Number(menu.minOrderValue) : 0;
  const total = subtotal + deliveryCharge;
  const canPlaceDelivery =
    orderType !== 'delivery' ||
    (deliveryAddress.trim() &&
      deliveryPinCode.trim().length === 6 &&
      subtotal >= minOrderValue &&
      (deliveryFeeInfo?.deliverable !== false));

  const restaurantName = menu?.restaurantName || tableInfo?.restaurantName;
  const restaurantRating = dishSummary.restaurantRating || { avgStars: 0, reviewCount: 0 };
  const dishSummaryMap = (dishSummary.dishSummaries || []).reduce((acc, d) => {
    acc[d.menuItemId] = d;
    return acc;
  }, {});
  const suggestionIds = new Set(
    (customerSuggestions || []).map((s) => s._id?.toString?.() ?? s._id)
  );
  const currentOrderStatusLabel =
    currentOrderStatus === 'received'
      ? 'Received'
      : currentOrderStatus === 'preparing'
        ? 'Preparing'
        : currentOrderStatus === 'ready'
          ? 'Ready'
          : currentOrderStatus === 'served' || currentOrderStatus === 'delivered'
            ? 'Served'
            : currentOrderStatus === 'pending_approval'
              ? 'Awaiting Captain Approval'
              : currentOrderStatus === 'rejected'
                ? 'Order Declined'
                : currentOrderStatus
                  ? String(currentOrderStatus)
                  : null;

  const quickAddItems = useMemo(() => {
    if (aiUpsellIds.length > 0 && menu?.items?.length) {
      const idSet = new Set(aiUpsellIds.map(String));
      return menu.items.filter((i) => idSet.has(String(i._id)));
    }
    if (customerSuggestions.length > 0) return customerSuggestions;
    if (lastCheckoutSuggestions.length > 0) {
      return lastCheckoutSuggestions.slice(0, 4).map((s) => {
        const full = (menu?.items || []).find((i) => String(i._id) === String(s.menuItemId));
        return full || { _id: s.menuItemId, name: s.name, price: s.price, imageUrl: s.imageUrl };
      });
    }
    const allItems = menu?.items || [];
    const byCat = allItems.reduce((acc, item) => {
      (acc[item.category] = acc[item.category] || []).push(item);
      return acc;
    }, {});
    const desserts = (byCat['Desserts'] || byCat['desserts'] || []).slice(0, 4);
    const breads = (byCat['Breads'] || byCat['breads'] || []).slice(0, 3);
    const beverages = (byCat['Beverages'] || byCat['beverages'] || []).slice(0, 5);
    return [...desserts, ...breads, ...beverages].slice(0, 10);
  }, [aiUpsellIds, menu?.items, customerSuggestions, lastCheckoutSuggestions]);

  useEffect(() => {
    if (!['served', 'delivered'].includes(orderStatus)) return;
    if (postServeNudgeFiredRef.current) return;
    if (!menu?.upsell) return; // upsell off for the customer app
    const aggressiveness = menu?.upsell?.aggressiveness ?? 'moderate';
    if (aggressiveness === 'subtle') return;
    const t = setTimeout(() => {
      postServeNudgeFiredRef.current = true;
      if (cartRef.current?.length === 0 && quickAddItems.length > 0) {
        setPostServeToast(quickAddItems.slice(0, 2));
      }
    }, 3 * 60 * 1000);
    return () => clearTimeout(t);
  }, [orderStatus, menu?.upsell, quickAddItems.length]);

  // --- Data loading ---
  useEffect(() => {
    debug('SessionLayout', 'data load effect start', { restaurantId, tableToken, deliveryOnly });
    if (!restaurantId) {
      debug('SessionLayout', 'no restaurantId → invalid link');
      setError('Invalid link');
      setLoading(false);
      return;
    }
    if (deliveryOnly) {
      debug('SessionLayout', 'delivery mode → getPublicMenu + getBestsellers');
      Promise.all([
        getPublicMenu(restaurantId),
        getBestsellers(restaurantId).catch(() => ({ bestsellers: [] })),
      ])
        .then(([menuData, bestsellersData]) => {
          debug('SessionLayout', 'delivery menu loaded', !!menuData?.items);
          if (!menuData.deliveryEnabled) {
            setError('Delivery is not available for this restaurant.');
            return;
          }
          setTableInfo({ restaurantId, restaurantName: menuData.restaurantName });
          setMenu(menuData);
          setBestsellers(bestsellersData?.bestsellers ?? []);
          setDishSummary({ dishSummaries: [], restaurantRating: { avgStars: 0, reviewCount: 0 } });
          const storedCustomer = loadCustomerForRestaurant(restaurantId);
          if (storedCustomer?.phone) {
            setCustomerName(storedCustomer.name || '');
            setCustomerPhone(storedCustomer.phone || '');
          }
          setView('menu');
          navigate(`/r/${restaurantId}/delivery/menu`);
        })
        .catch((err) => {
          debug('SessionLayout', 'delivery menu FAILED', err?.message || err);
          setError(err.response?.status === 404 ? 'Restaurant not found' : 'Failed to load');
        })
        .finally(() => setLoading(false));
      return;
    }
    if (!tableToken) {
      debug('SessionLayout', 'no tableToken → invalid link');
      setError('Invalid link');
      setLoading(false);
      return;
    }
    debug('SessionLayout', 'calling resolveTable', tableToken, { loadAttempt });
    let retrying = false;
    resolveTable(tableToken)
      .then((data) => {
        debug('SessionLayout', 'resolveTable ok', { tableId: data?.tableId, restaurantName: data?.restaurantName });
        setTableInfo(data);
        tableInfoRef.current = data;
        const rid = data?.restaurantId?._id ?? data?.restaurantId;
        const storedOwnerToken = rid && tableToken ? getOwnerToken(rid, tableToken) : null;
        const storedSessionId = rid && tableToken ? loadTableSessionId(rid, tableToken) : null;
        return startTableSession(tableToken, storedOwnerToken, storedSessionId).then((sessionRes) => ({ ...data, sessionRes, rid }));
      })
      .then(({ sessionRes, rid }) => {
        debug('SessionLayout', 'startTableSession ok', { started: sessionRes?.started, sessionId: sessionRes?.sessionId, isOwner: sessionRes?.isOwner });
        if (sessionRes?.closed === true) {
          // The session this phone belongs to was settled. Say goodbye; store nothing.
          debug('SessionLayout', 'session already closed → goodbye');
          setGoodbyeRestaurantName(tableInfoRef.current?.restaurantName ?? '');
          setGoodbyeClosedOnLoad(true);
          setView('goodbye');
          setLoading(false);
          return null;
        }
        const groupParam = searchParams.get('group')?.trim();
        if (sessionRes.started === true) {
          // #322 Bug 5: the server opened a NEW session on this table, so whatever
          // this device still remembers belongs to the people who just left.
          // Everything orderStorage keeps is keyed by restaurant + table, never by
          // session, so without this the next effect re-hydrates the previous
          // customer's order AND their un-submitted review prompt into this
          // customer's view. Must run BEFORE setTableSessionId: the helper decides
          // by comparing the stored id with the new one.
          if (wipeTableStateForNewOccupancy(rid, tableToken, sessionRes.sessionId)) {
            debug('SessionLayout', 'new occupancy → cleared the previous customer from this device');
            setOrderResult(null);
            setSessionOrders([]);
            setReviewSubmitted(false);
          }
          saveTableSessionId(rid, tableToken, sessionRes.sessionId);
          setTableSessionId(sessionRes.sessionId);
          if (sessionRes.ownerToken) saveOwnerToken(rid, tableToken, sessionRes.ownerToken);
        }
        const localSessionMatch = loadTableSessionId(rid, tableToken) === String(sessionRes?.sessionId);
        const isResume =
          sessionRes.started === false &&
          !groupParam &&
          sessionRes?.sessionId != null &&
          (localSessionMatch || sessionRes?.isOwner === true);
        if (sessionRes.started === false && !groupParam && !isResume) {
          if (sessionSuccessRef.current) {
            debug('SessionLayout', 'ignoring started:false (another request already started)');
            return null;
          }
          const storedSession = loadSession(rid, tableToken);
          const storedCustomer = loadCustomerForRestaurant(rid);
          const hasLocalData = (storedSession?.orders?.length > 0) || !!storedCustomer?.phone;
          if (hasLocalData) {
            debug('SessionLayout', 'resuming via local data (same customer, different browser context)');
            saveTableSessionId(rid, tableToken, sessionRes.sessionId);
            setTableSessionId(sessionRes.sessionId);
          } else {
            debug('SessionLayout', 'table occupied (session already existed)');
            setTableOccupied(true);
            setLoading(false);
            return null;
          }
        }
        if (!sessionRes.started) {
          saveTableSessionId(rid, tableToken, sessionRes.sessionId);
          setTableSessionId(sessionRes.sessionId);
        }
        if (isResume) {
          debug('SessionLayout', 'resuming same session (refresh or ownerToken)');
        }
        sessionSuccessRef.current = true;
        setTableOccupied(false);
        setSessionStartedByMe(sessionRes.started === true);
        debug('SessionLayout', 'calling getPublicMenu + getDishSummary + getBestsellers');
        return Promise.all([
          getPublicMenu(rid),
          getDishSummary(rid).catch(() => ({
            dishSummaries: [],
            restaurantRating: { avgStars: 0, reviewCount: 0 },
          })),
          getBestsellers(rid).catch(() => ({ bestsellers: [] })),
        ]).then((result) => ({ result, rid }));
      })
      .then((payload) => {
        if (!payload) return;
        const { result, rid: ridFinal } = payload;
        const [menuData, summaryData, bestsellersData] = result;
        debug('SessionLayout', 'menu + summary + bestsellers loaded', { items: menuData?.items?.length });
        setTableOccupied(false);
        setMenu(menuData);
        setDishSummary(summaryData);
        setBestsellers(bestsellersData?.bestsellers ?? []);
        const storedCustomer = loadCustomerForRestaurant(ridFinal);
        if (storedCustomer?.phone) {
          setCustomerName(storedCustomer.name || '');
          setCustomerPhone(storedCustomer.phone || '');
        }
        setView('menu');
        navigate(`/r/${ridFinal}/t/${tableToken}/menu`);
      })
      .catch((err) => {
        debug('SessionLayout', 'data load FAILED', err?.message || err, err?.response?.data);
        const status = err.response?.status;
        if (status === 403 && err.response?.data?.error === 'TABLE_NOT_OCCUPIED') {
          setTableNotOccupied(true);
          return;
        }
        if (status === 404) {
          setLoadError({ message: 'Invalid or expired QR', canRetry: false });
          return;
        }
        // No response (dropped connection, timeout), a server error, or "too many
        // requests" from a busy shared Wi-Fi: worth one quiet retry before asking.
        const transient = !err.response || status >= 500 || status === 429;
        if (transient && !autoRetriedRef.current) {
          autoRetriedRef.current = true;
          retrying = true;
          setTimeout(() => setLoadAttempt((a) => a + 1), 1500);
          return;
        }
        setLoadError({ message: "We couldn't load the menu", canRetry: true });
      })
      .finally(() => { if (!retrying) setLoading(false); });
  }, [restaurantId, tableToken, deliveryOnly, loadAttempt]);

  useEffect(() => {
    if (!tableInfo?.restaurantId || !effectiveTableToken) return;
    const stored = loadCurrentOrder(tableInfo.restaurantId, effectiveTableToken);
    if (stored) setOrderResult(stored);
    const session = loadSession(tableInfo.restaurantId, effectiveTableToken);
    setSessionOrders(session.orders || []);
  }, [tableInfo?.restaurantId, effectiveTableToken]);

  useEffect(() => {
    if (!tableInfo?.restaurantId) return;
    const stored = loadCustomerForRestaurant(tableInfo.restaurantId);
    if (stored?.name) setCustomerName(stored.name);
    if (stored?.phone) setCustomerPhone(stored.phone);
  }, [tableInfo?.restaurantId]);

  useEffect(() => {
    if (isCounterRoute) return;
    const rid = tableInfo?.restaurantId;
    if (!rid || !menu?.repeatCustomer) return;
    const phone = (customerPhone || '').trim();
    // customerPhone changes on every keystroke; identify only once the number is a
    // complete mobile, or the server saves a Customer per prefix ("0", "08", "085"...).
    if (!isValidPhone(phone)) return;
    const sessKey = `rb_brain_ident_${rid}_${phone}`;
    try {
      if (typeof sessionStorage === 'undefined') return;
      const prev = sessionStorage.getItem(sessKey);
      if (prev === '1' || prev === 'pending') return;
      sessionStorage.setItem(sessKey, 'pending');
    } catch {
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const data = await identifyCustomer(rid, { phone, name: (customerName || '').trim() });
        if (cancelled) {
          try {
            sessionStorage.removeItem(sessKey);
          } catch {
            /* ignore */
          }
          return;
        }
        try {
          sessionStorage.setItem(sessKey, '1');
        } catch {
          /* ignore */
        }
        if (data?.isReturning && data?.customer?.name) {
          setWelcomeBackName(data.customer.name);
        }
        const b = data?.brain;
        const hasLast = Array.isArray(b?.last_order_items) && b.last_order_items.length > 0;
        const visits = b?.visit_count ?? 0;
        const returning = b?.is_returning_customer === true || visits > 1;
        if (!b || !returning || !hasLast) return;

        let dismissed = false;
        try {
          dismissed =
            typeof sessionStorage !== 'undefined' &&
            sessionStorage.getItem(`rb_ret_dismiss_${rid}_${phone}`) === '1';
        } catch {
          dismissed = false;
        }
        if (dismissed) return;

        setReturningBrain(b);
        setShowReturningCustomer(true);
      } catch {
        try {
          sessionStorage.removeItem(sessKey);
        } catch {
          /* ignore */
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isCounterRoute, tableInfo?.restaurantId, menu?.repeatCustomer, customerPhone, customerName]);

  useEffect(() => {
    const rid = tableInfo?.restaurantId || restaurantId;
    if (!rid || !customerPhone?.trim()) {
      setUsualHistory(null);
      return;
    }
    setUsualLoading(true);
    getCustomerHistory(rid, customerPhone)
      .then((data) => {
        if (data?.items?.length > 0) setUsualHistory(data);
        else setUsualHistory(null);
      })
      .catch(() => setUsualHistory(null))
      .finally(() => setUsualLoading(false));
  }, [tableInfo?.restaurantId, restaurantId, customerPhone]);

  useEffect(() => {
    const g = searchParams.get('group')?.trim();
    if (!g || !tableInfo?.restaurantId || !menu) return;
    if (groupId === g) return;
    joinGroup(tableInfo.restaurantId, g)
      .then((data) => {
        setCart(data.items || []);
        setGroupMemberCount(data.memberCount ?? 1);
        setGroupId(g.trim());
        setJoinCode(g.trim());
        setIsGroupOrder(true);
        setIsGroupStarter(false);
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.delete('group');
          return next;
        }, { replace: true });
      })
      .catch(() => setGroupJoinError('Group expired or invalid'));
  }, [tableInfo?.restaurantId, menu, searchParams, groupId]);

  useEffect(() => {
    if (!isGroupOrder || !groupId) return;
    const cleanup = subscribeGroupCart(groupId, (payload) => {
      if (payload?.items) setCart(payload.items);
      if (payload?.memberCount != null) setGroupMemberCount(payload.memberCount);
    });
    return cleanup;
  }, [isGroupOrder, groupId]);

  useEffect(() => {
    if (!tableInfo?.restaurantId || !customer?.phone) {
      setCustomerSuggestions([]);
      return;
    }
    getCustomerSuggestions(tableInfo.restaurantId, customer.phone)
      .then((data) => setCustomerSuggestions(data.suggestions || []))
      .catch(() => setCustomerSuggestions([]));
  }, [tableInfo?.restaurantId, customer?.phone]);

  useEffect(() => {
    if (!isCounterRoute || !tableInfo?.restaurantId || !effectiveTableToken) return;
    if (orderResult) return;
    const activeOrder = loadActiveCounterOrder(tableInfo.restaurantId, effectiveTableToken);
    if (!activeOrder) return;
    setOrderResult(activeOrder);
    setOrderStatus(activeOrder.status || 'received');
  }, [isCounterRoute, tableInfo?.restaurantId, effectiveTableToken, orderResult]);

  // Seed the "My orders" pill count from the device wallet on the counter route.
  useEffect(() => {
    if (!isCounterRoute || !tableInfo?.restaurantId) return;
    setMyOrdersCount(getOrders(tableInfo.restaurantId).length);
  }, [isCounterRoute, tableInfo?.restaurantId]);

  useEffect(() => {
    if (!isCounterRoute || !tableInfo?.restaurantId || !menu || !effectiveTableToken) return;
    if (orderResult) return;
    if (loadActiveCounterOrder(tableInfo.restaurantId, effectiveTableToken)) return;
    let cancelled = false;
    api.get(`/public/restaurants/${tableInfo.restaurantId}/combo-templates`)
      .then((comboRes) => {
        if (!cancelled) setComboTemplates(Array.isArray(comboRes.data) ? comboRes.data : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isCounterRoute, tableInfo?.restaurantId, menu, effectiveTableToken, orderResult]);

  useEffect(() => {
    if (!orderResult?._id || !tableInfo?.restaurantId || !effectiveTableToken) return;
    if (orderResult.orderType !== 'counter' && !orderResult.isCounter) return;
    saveCurrentOrder(
      tableInfo.restaurantId,
      effectiveTableToken,
      { ...orderResult, status: orderStatus ?? orderResult.status },
      tableInfo
    );
  }, [orderResult, orderStatus, tableInfo?.restaurantId, effectiveTableToken, tableInfo]);

  useEffect(() => {
    if (!orderResult?._id) return;
    const cleanup = subscribeOrderStatus(orderResult._id, (status, wp, fullOrder) => {
      setOrderStatus(status);
      if (wp) setWaveProgress(wp);
      if (fullOrder?.queuePosition) {
        setOrderResult((prev) =>
          prev && fullOrder ? { ...prev, queuePosition: fullOrder.queuePosition, estimatedTime: fullOrder.estimatedTime ?? prev.estimatedTime } : prev
        );
      }
      if (status === 'cancelled') {
        clearCurrentOrder(orderResult.restaurantId, orderResult.tableToken);
        setOrderResult(null);
      } else if (status === 'rejected') {
        // Keep the order on screen so the declined view can show why (#311).
        setOrderResult((prev) => (prev ? { ...prev, status: 'rejected', captainNote: fullOrder?.captainNote ?? prev.captainNote } : prev));
      }
    });
    return cleanup;
  }, [orderResult?._id]);

  useEffect(() => {
    if (!orderResult?.orderNumber || !orderResult?.restaurantId) return;
    refreshOrderStatus();
    pollRef.current = setInterval(refreshOrderStatus, 12000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [refreshOrderStatus, orderResult?.orderNumber, orderResult?.restaurantId]);

  // ── Order-ready notification: vibrate + chime + browser notification + banner ──
  useEffect(() => {
    if (orderStatus !== 'ready' || readyNotifiedRef.current) return;
    readyNotifiedRef.current = true;
    notifyOrderReady(orderResult?.orderNumber);
    setShowReadyBanner(true);
    const timer = setTimeout(() => setShowReadyBanner(false), 8000);
    return () => clearTimeout(timer);
  }, [orderStatus, orderResult?.orderNumber]);

  // Reset the ready-notified flag when a new order is placed
  useEffect(() => {
    if (orderResult?._id) readyNotifiedRef.current = false;
  }, [orderResult?._id]);

  // Hydrate tableSessionId from storage (e.g. after refresh)
  useEffect(() => {
    if (deliveryOnly || !tableInfo?.restaurantId || !effectiveTableToken || tableSessionId) return;
    const stored = loadTableSessionId(tableInfo.restaurantId, effectiveTableToken);
    if (stored) setTableSessionId(stored);
  }, [deliveryOnly, tableInfo?.restaurantId, effectiveTableToken, tableSessionId]);

  // Persist last session for PWA Home "Continue at [Restaurant]"
  useEffect(() => {
    if (!tableInfo?.restaurantId || !effectiveTableToken) return;
    if (deliveryOnly) {
      const name = tableInfo.restaurantName || menu?.restaurantName || '';
      saveLastSession(tableInfo.restaurantId, effectiveTableToken, name, menu?.slug);
      return;
    }
    if (!tableSessionId) return;
    const name = tableInfo.restaurantName || menu?.restaurantName || '';
    saveLastSession(tableInfo.restaurantId, effectiveTableToken, name, menu?.slug);
  }, [tableInfo?.restaurantId, tableInfo?.restaurantName, tableInfo?.tableId, effectiveTableToken, tableSessionId, deliveryOnly, menu?.restaurantName, menu?.slug]);

  // Dynamic manifest for "Add to Home Screen" = restaurant name when in session
  useEffect(() => {
    const rid = tableInfo?.restaurantId;
    const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) return;
    const originalHref = link.getAttribute('href');
    if (rid) {
      const manifestUrl = `${apiBase}/public/restaurants/${rid}/manifest`;
      link.setAttribute('href', manifestUrl);
      return () => {
        if (originalHref) link.setAttribute('href', originalHref);
      };
    }
    return undefined;
  }, [tableInfo?.restaurantId]);

  useEffect(() => {
    if (!tableSessionId || deliveryOnly) return;
    const cleanup = subscribeTableOrderReady(tableSessionId, (data) => {
      if (data?.orderNumber === orderResult?.orderNumber) return;
      notifyOrderReady(data?.orderNumber);
      setTableReadyBanner({ orderNumber: data?.orderNumber, tableNumber: data?.tableNumber });
    });
    return cleanup;
  }, [tableSessionId, deliveryOnly, orderResult?.orderNumber]);

  useEffect(() => {
    if (!tableReadyBanner) return;
    const timer = setTimeout(() => setTableReadyBanner(null), 8000);
    return () => clearTimeout(timer);
  }, [tableReadyBanner]);

  useEffect(() => {
    const maxEnd = Math.max(callCooldownUntil.waiter, callCooldownUntil.assistance);
    if (Date.now() >= maxEnd) return;
    const id = setInterval(() => setCallCooldownTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [callCooldownUntil]);

  useEffect(() => {
    if (isIOS() && isStandalone() && typeof localStorage !== 'undefined' && !localStorage.getItem(getIOSFirstStandaloneKey())) {
      setShowIOSWelcomeStrip(true);
    }
  }, []);

  useEffect(() => {
    if (!tableInfo?.restaurantId || (!deliveryOnly && !tableInfo?.tableId) || !effectiveTableToken)
      return;
    if (tableInfo?.isCounter) return; // No session to close for counter
    const cleanup = subscribeTableSession(
      tableInfo.restaurantId,
      tableInfo.tableId,
      (payload) => {
        if (tableInfo?.restaurantId && effectiveTableToken) {
          clearSession(tableInfo.restaurantId, effectiveTableToken);
        }
        setSessionOrders([]);
        setCustomerBill(null);
        setGoodbyeRestaurantName(payload?.restaurantName ?? tableInfo?.restaurantName ?? '');
        setView('goodbye');
      },
      () => setSessionPaymentStatus('paid'),
      () => refreshCustomerBill()
    );
    return cleanup;
  }, [
    tableInfo?.restaurantId,
    tableInfo?.tableId,
    tableInfo?.restaurantName,
    tableInfo?.isCounter,
    effectiveTableToken,
    deliveryOnly,
    refreshCustomerBill,
  ]);

  useEffect(() => {
    const rid = tableInfo?.restaurantId;
    if (!rid) return;
    const cleanup = subscribeMenuAvailability(rid, () => { refreshMenuAvailability(); });
    return cleanup;
  }, [tableInfo?.restaurantId, refreshMenuAvailability]);

  useEffect(() => {
    if (
      deliveryOnly ||
      tableInfo?.isCounter ||
      !tableInfo?.restaurantId ||
      !effectiveTableToken ||
      effectiveTableToken === 'delivery' ||
      !tableSessionId
    ) {
      return undefined;
    }
    const PING_MS = 2.5 * 60 * 1000;
    const ping = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      pingTableSession(effectiveTableToken).catch(() => {});
    };
    const id = setInterval(ping, PING_MS);
    const onVis = () => {
      if (document.visibilityState === 'visible') ping();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [
    deliveryOnly,
    tableInfo?.isCounter,
    tableInfo?.restaurantId,
    effectiveTableToken,
    tableSessionId,
  ]);

  useEffect(() => {
    if (!tableInfo?.restaurantId || !effectiveTableToken || orderResult) {
      setCurrentOrderFromStorage(null);
      setCurrentOrderStatus(null);
      return;
    }
    const stored = loadCurrentOrder(tableInfo.restaurantId, effectiveTableToken);
    if (!stored?.orderNumber || !stored?.restaurantId) {
      setCurrentOrderFromStorage(null);
      setCurrentOrderStatus(null);
      return;
    }
    setCurrentOrderFromStorage(stored);
    setCurrentOrderStatus(stored.status ?? null);
    const poll = () => {
      getOrderStatus(stored.orderNumber, stored.restaurantId)
        .then((data) => {
          setCurrentOrderStatus(data.status);
          if (data.status != null || data.captainNote !== undefined) {
            const updated = { ...stored, status: data.status ?? stored.status, captainNote: data.captainNote ?? stored.captainNote };
            saveCurrentOrder(tableInfo.restaurantId, effectiveTableToken, updated, tableInfo);
            setCurrentOrderFromStorage(updated);
          }
        })
        .catch(() => setCurrentOrderStatus(null));
    };
    poll();
    const interval = setInterval(poll, 10000);
    return () => clearInterval(interval);
  }, [tableInfo?.restaurantId, effectiveTableToken, orderResult]);

  // --- Handlers ---
  const handlePlaceOrder = (onSuccessOrPaymentMethod, onSuccessCallback, options) => {
    // Support call signatures:
    // 1. handlePlaceOrder('cash')  — from CartFooter with payment method
    // 2. handlePlaceOrder(onSuccess) — legacy call from chat/waiter widget
    // 3. handlePlaceOrder(undefined, undefined, { placeWithoutOffer: true }) — place without combo/offer
    let paymentMethod = 'cash';
    let onSuccess = null;
    if (typeof onSuccessOrPaymentMethod === 'function') {
      onSuccess = onSuccessOrPaymentMethod;
    } else if (typeof onSuccessOrPaymentMethod === 'string') {
      paymentMethod = onSuccessOrPaymentMethod;
      onSuccess = onSuccessCallback || null;
    }
    const placeWithoutOffer = options?.placeWithoutOffer === true;

    if (!tableInfo || cart.length === 0) return;

    // Mandatory customer capture (settings.pwaCustomerCapture). Gated HERE and
    // not only in the cart because the chat/waiter widget places orders without
    // ever opening it — this is the one function every app order passes through.
    const missingDetails = missingCustomerDetails({
      required: customerCaptureRequired(menu?.settings),
      name: customerName,
      phone: customerPhone?.trim() ? customerPhone : deliveryPhone,
      isValidPhone,
    });
    if (missingDetails) {
      setError(missingDetails.message);
      return;
    }

    // Self-order QR payment mode gates how a counter order pays. 'counter' (the
    // default) always pays at the counter (cash); 'online' forces pre-pay; 'both'
    // honors the method the customer picked in the cart. This reuses the existing
    // gateway path below (which triggers when paymentMethod !== 'cash').
    if (isCounterRoute && tableInfo.isCounter) {
      const soMode = menu?.settings?.selfOrderPaymentMode;
      const payFlow = resolveSelfOrderPay(soMode, paymentMethod === 'cash' ? 'counter' : 'online');
      paymentMethod = payFlow === 'online' ? (paymentMethod !== 'cash' ? paymentMethod : 'online') : 'cash';
    }

    if (orderType === 'delivery') {
      if (!deliveryAddress.trim()) {
        setError('Please enter delivery address');
        return;
      }
      if (!deliveryPinCode.trim() || deliveryPinCode.trim().length !== 6) {
        setError('Please enter a 6-digit pin code');
        return;
      }
      if (deliveryFeeInfo?.deliverable === false) {
        setError(deliveryFeeInfo?.message || 'We don\'t deliver to your area');
        return;
      }
      if (subtotal < minOrderValue) {
        setError(`Minimum order value is ₹${minOrderValue}`);
        return;
      }
      if (!deliveryPhone.trim() && !customerPhone.trim()) {
        setError('Please enter your phone number');
        return;
      }
    }
    setError('');
    setPlacing(true);
    const effectiveOrderType = tableInfo.isCounter ? 'counter' : orderType;
    const payload = {
      restaurantId: tableInfo.restaurantId,
      orderType: effectiveOrderType,
      items: cart.map((c) =>
        c.comboTemplateId
          ? {
              comboTemplateId: c.comboTemplateId,
              quantity: c.quantity,
              price: c.price,
              name: c.name,
              comboSelections: c.comboSelections,
              source: c.source || 'manual',
            }
          : {
              menuItemId: c.menuItemId,
              quantity: c.quantity,
              price: c.price,
              instructions:
                instructions[c.menuItemId?.toString?.() ?? c.menuItemId] ?? c.instructions ?? undefined,
              variantKey: c.variantKey ?? undefined,
              variantLabel: c.variantLabel ?? undefined,
              selectedModifiers: c.selectedModifiers ?? undefined,
              source: c.source || 'manual',
              courseOrder: courseOverrides[`${c.menuItemId}-${c.variantKey ?? ''}`] ?? undefined,
            }
      ),
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      moodSelected: moodSelected.trim() || undefined,
      paymentMethod,
      customerNote: customerNote.trim() || undefined,
    };
    if (customer?._id) payload.customerId = customer._id;
    if (!placeWithoutOffer) {
      if (offerId) payload.offerId = offerId;
      else if (offerCode?.trim()) payload.offerCode = offerCode.trim();
    }
    if (effectiveOrderType === 'counter') {
      payload.tableToken = tableToken;
      payload.isTakeaway = isTakeaway;
      payload.intake = 'self_qr'; // customer's own phone via the printed self-order QR
    } else if (orderType === 'dine_in') {
      payload.tableToken = effectiveTableToken === 'delivery' ? undefined : tableToken;
    } else {
      payload.delivery = {
        address: deliveryAddress.trim(),
        landmark: deliveryLandmark.trim() || undefined,
        phone: deliveryPhone.trim() || customerPhone.trim() || undefined,
        pinCode: deliveryPinCode.trim() || undefined,
        lat: deliveryCoords?.[1],
        lng: deliveryCoords?.[0],
      };
    }

    const finishOrder = (data) => {
      if (effectiveOrderType === 'delivery' && saveAddressChecked && tableInfo?.restaurantId) {
        saveAddress(tableInfo.restaurantId, {
          address: deliveryAddress.trim(),
          landmark: deliveryLandmark.trim() || undefined,
          pinCode: deliveryPinCode.trim(),
          phone: deliveryPhone.trim() || customerPhone.trim() || '',
          coords: deliveryCoords ? [deliveryCoords[0], deliveryCoords[1]] : undefined,
        });
      }
      lastOrderedCartNamesRef.current = cart.map((c) => c.name).filter(Boolean);
      const orderWithToken = { ...data, tableToken: data.tableToken ?? effectiveTableToken };
      setOrderResult(orderWithToken);
      if (effectiveOrderType === 'counter') {
        recordSelfOrder(tableInfo.restaurantId, orderWithToken); // self-order device wallet
        setMyOrdersCount(getOrders(tableInfo.restaurantId).length);
      }
      saveCurrentOrder(tableInfo.restaurantId, effectiveTableToken, orderWithToken, tableInfo);
      const session = addOrderToSession(
        tableInfo.restaurantId,
        effectiveTableToken,
        orderWithToken,
        tableInfo
      );
      setSessionOrders(session.orders || []);
      setCart([]);
      setInstructions({});
      setCustomerNote('');
      setCourseOverrides({});
      setOfferCode('');
      setOfferId(null);
      if (isGroupOrder && groupId) {
        updateGroupCart(tableInfo.restaurantId, groupId, []).catch(() => {});
        setGroupId(null);
        setJoinCode('');
        setJoinLink('');
        setIsGroupOrder(false);
        setIsGroupStarter(false);
        setGroupMemberCount(1);
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        tryRegisterPushForOrder(data._id);
      }
      if (typeof onSuccess === 'function') onSuccess();
    };

    // Location check (menu.settings.pwaGeofence, 9 Teas #15): attach the phone's
    // position; the server refuses an order placed provably away from the shop.
    // No position (refused / no fix) still places — the server flags it for staff.
    const wantsLocation = menu?.settings?.pwaGeofence === true && effectiveOrderType !== 'delivery';
    const withLocation = wantsLocation
      ? getCustomerLocation().then((loc) => (loc ? { ...payload, customerLocation: loc } : payload))
      : Promise.resolve(payload);

    withLocation
      .then(placeOrder)
      .then(async (data) => {
        if (data.error) {
          const missing = data.missingComboItems;
          const message =
            Array.isArray(missing) && missing.length > 0
              ? `Add these to complete your combo: ${missing.map((m) => m.name + (m.requiredQty > 1 ? ` (×${m.requiredQty})` : '')).join(', ')}`
              : data.error === 'TOO_FAR'
                ? (data.message || 'You need to be at the restaurant to order.')
                : data.error;
          setError(message);
          setPlacing(false);
          return;
        }

        // If pre-pay required, open payment gateway before finishing
        if (data.status === 'payment_pending' && paymentMethod !== 'cash') {
          try {
            const pc = menu?.paymentConfig;
            const amountPaise = Math.round(data.total * 100);
            const paymentOrder = await createPaymentOrder(tableInfo.restaurantId, {
              orderId: data._id,
              amount: amountPaise,
            });

            // Redirect-flow gateways (PhonePe v2) navigate the phone to the hosted
            // checkout; confirmation is reconciled at /payment/callback on return.
            if (resolvePwaPayAction(pc?.gateway) === 'redirect' && paymentOrder.redirectUrl) {
              savePendingPayment({ restaurantId: tableInfo.restaurantId, orderId: data._id, orderNumber: data.orderNumber, tableToken: effectiveTableToken });
              window.location.href = paymentOrder.redirectUrl;
              return;
            }

            await new Promise((resolve, reject) => {
              openPaymentCheckout({
                gateway: pc?.gateway,
                gatewayPublicKey: paymentOrder.gatewayPublicKey,
                gatewayOrderId: paymentOrder.gatewayOrderId,
                amount: paymentOrder.amount,
                currency: paymentOrder.currency,
                restaurantName: tableInfo.restaurantName || menu?.restaurantName,
                customerName: customerName.trim(),
                customerPhone: customerPhone.trim(),
                paymentSessionId: paymentOrder.paymentSessionId,
                redirectUrl: paymentOrder.redirectUrl,
                txnToken: paymentOrder.txnToken,
                onSuccess: async (response) => {
                  try {
                    await verifyPayment(tableInfo.restaurantId, {
                      orderId: data._id,
                      gatewayOrderId: response.gatewayOrderId,
                      gatewayPaymentId: response.gatewayPaymentId,
                      gatewaySignature: response.gatewaySignature,
                    });
                    resolve();
                  } catch (err) {
                    reject(new Error('Payment verification failed'));
                  }
                },
                onFailure: (reason) => reject(new Error(reason || 'Payment cancelled')),
              });
            });
          } catch (err) {
            // Payment failed or cancelled — order stays in payment_pending
            setError(err.message || 'Payment failed. You can retry from your orders.');
            setPlacing(false);
            return;
          }
        }

        finishOrder(data);
      })
      .catch((err) => setError(err.message || 'Order failed'))
      .finally(() => setPlacing(false));
  };

  // Handle post-pay online payment from BillView
  const handlePayBillOnline = async (totalAmount) => {
    if (!tableInfo?.restaurantId || payingOnline) return;
    setPayingOnline(true);
    setError('');
    try {
      const pc = menu?.paymentConfig;
      const sessionId = loadTableSessionId(tableInfo.restaurantId, effectiveTableToken);
      const amountPaise = Math.round(totalAmount * 100);
      const paymentOrder = await createPaymentOrder(tableInfo.restaurantId, {
        sessionId,
        amount: amountPaise,
      });

      // NOTE: session-bill (dine-in) online pay via a redirect gateway (PhonePe v2)
      // is out of scope for this feature — the /payment/callback reconcile is
      // order-based, not session-based. Left on the existing checkout path.

      await new Promise((resolve, reject) => {
        openPaymentCheckout({
          gateway: pc?.gateway,
          gatewayPublicKey: paymentOrder.gatewayPublicKey,
          gatewayOrderId: paymentOrder.gatewayOrderId,
          amount: paymentOrder.amount,
          currency: paymentOrder.currency,
          restaurantName: tableInfo.restaurantName || menu?.restaurantName,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          paymentSessionId: paymentOrder.paymentSessionId,
          redirectUrl: paymentOrder.redirectUrl,
          txnToken: paymentOrder.txnToken,
          onSuccess: async (response) => {
            try {
              await verifyPayment(tableInfo.restaurantId, {
                sessionId,
                gatewayOrderId: response.gatewayOrderId,
                gatewayPaymentId: response.gatewayPaymentId,
                gatewaySignature: response.gatewaySignature,
              });
              setSessionPaymentStatus('paid');
              resolve();
            } catch (err) {
              reject(new Error('Payment verification failed'));
            }
          },
          onFailure: (reason) => reject(new Error(reason || 'Payment cancelled')),
        });
      });
    } catch (err) {
      setError(err.message || 'Payment failed');
    } finally {
      setPayingOnline(false);
    }
  };

  const handlePlaceWaterOrder = (cold, onSuccess) => {
    if (!tableInfo || orderType !== 'dine_in') return;
    setError('');

    const waterLabel = cold ? 'water' : 'water';
    const allItems = menu?.items || [];
    const waterItem = allItems.find((item) => {
      if (!item.isAvailable) return false;
      const n = (item.name || '').toLowerCase();
      if (cold) return n.includes('water') && (n.includes('cold') || n.includes('mineral') || n.includes('bottle'));
      return n.includes('water') && !n.includes('cold') && !n.includes('mineral') && !n.includes('soda');
    }) || allItems.find((item) => item.isAvailable && (item.name || '').toLowerCase().includes(waterLabel));

    if (waterItem) {
      const price = waterItem.priceVariants?.length > 0 ? waterItem.priceVariants[0].price : waterItem.price;
      const variantKey = waterItem.priceVariants?.length > 0 ? waterItem.priceVariants[0].key : undefined;
      const variantLabel = waterItem.priceVariants?.length > 0 ? waterItem.priceVariants[0].label : undefined;
      addToCart(waterItem, 1, price, variantKey, variantLabel, 'waiter');
      if (typeof onSuccess === 'function') onSuccess();
      return;
    }

    setPlacing(true);
    const payload = {
      restaurantId: tableInfo.restaurantId,
      orderType: 'dine_in',
      items: [
        {
          name: cold ? 'Water (Cold) – Please serve' : 'Water (Room temp) – Please serve',
          quantity: 1,
        },
      ],
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
    };
    if (customer?._id) payload.customerId = customer._id;
    payload.tableToken = effectiveTableToken === 'delivery' ? undefined : tableToken;
    placeOrder(payload)
      .then((data) => {
        if (data.error) throw new Error(data.error);
        const orderWithToken = { ...data, tableToken: data.tableToken ?? effectiveTableToken };
        setOrderResult(orderWithToken);
        saveCurrentOrder(tableInfo.restaurantId, effectiveTableToken, orderWithToken, tableInfo);
        const session = addOrderToSession(
          tableInfo.restaurantId,
          effectiveTableToken,
          orderWithToken,
          tableInfo
        );
        setSessionOrders(session.orders || []);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          tryRegisterPushForOrder(data._id);
        }
        if (typeof onSuccess === 'function') onSuccess();
      })
      .catch((err) => setError(err.message || 'Water order failed'))
      .finally(() => setPlacing(false));
  };

  const handleFeedbackComplete = () => {
    if (orderResult?.restaurantId && (orderResult?.tableToken ?? effectiveTableToken)) {
      clearCurrentOrder(orderResult.restaurantId, orderResult.tableToken ?? effectiveTableToken);
    }
    setOrderResult(null);
    setOrderStatus(null);
    setWaveProgress(null);
    setAiUpsellIds([]);
    setReviewSubmitted(false);
    setComplaintView(false);
    setComplaintSubmitted(false);
  };

  const handleOrderAgain = () => {
    setOrderResult(null);
    setOrderStatus(null);
    setWaveProgress(null);
    setAiUpsellIds([]);
    setReviewSubmitted(false);
    setComplaintView(false);
    setComplaintSubmitted(false);
    setView('menu');
    navigate(sessionBasePath ? `${sessionBasePath}/menu` : 'menu');
  };

  /** Clear current order from storage and UI so user can place a new order (e.g. after rejection). */
  const handleClearCurrentOrderAndOrderAgain = () => {
    if (tableInfo?.restaurantId && effectiveTableToken) {
      clearCurrentOrder(tableInfo.restaurantId, effectiveTableToken);
    }
    setCurrentOrderFromStorage(null);
    setCurrentOrderStatus(null);
    setOrderResult(null);
    setOrderStatus(null);
    setWaveProgress(null);
    setAiUpsellIds([]);
    setView('menu');
    navigate(sessionBasePath ? `${sessionBasePath}/menu` : 'menu');
  };

  const handleCounterReset = useCallback(() => {
    if (tableInfo?.restaurantId && effectiveTableToken) {
      clearCurrentOrder(tableInfo.restaurantId, effectiveTableToken);
    }
    setCurrentOrderFromStorage(null);
    setCurrentOrderStatus(null);
    setOrderResult(null);
    setOrderStatus(null);
    setWaveProgress(null);
    setAiUpsellIds([]);
    setReviewSubmitted(false);
    setComplaintView(false);
    setComplaintSubmitted(false);
    setCart([]);
    setInstructions({});
    setCustomerNote('');
    setCourseOverrides({});
    setView('menu');
    if (kioskMode) {
      setCustomerName('');
      setCustomerPhone('');
      setCustomer(null);
      setIsTakeaway(false);
    }
    navigate(sessionBasePath ? `${sessionBasePath}/menu` : 'menu');
  }, [tableInfo?.restaurantId, effectiveTableToken, sessionBasePath, navigate, kioskMode]);

  const handleViewBill = () => navigate(sessionBasePath ? `${sessionBasePath}/orders` : 'orders');
  const handleBillOrderMore = () => navigate(sessionBasePath ? `${sessionBasePath}/menu` : 'menu');

  const handleOrderUsual = useCallback(
    (items, _total, options) => {
      if (!items?.length) return;
      items.forEach((i) =>
        addToCart(
          { _id: i.menuItemId, name: i.name, price: i.price },
          i.qty || 1,
          i.price,
          i.variantKey,
          i.variantLabel,
          'reorder'
        )
      );
      if (!options?.skipNavigate) {
        navigate(sessionBasePath ? `${sessionBasePath}/cart` : 'cart');
      }
    },
    [addToCart, navigate, sessionBasePath]
  );

  const dismissReturningCustomer = useCallback(() => {
    const rid = tableInfo?.restaurantId;
    const phone = (customerPhone || '').trim();
    try {
      if (rid && phone && typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(`rb_ret_dismiss_${rid}_${phone}`, '1');
      }
    } catch {
      /* ignore */
    }
    setShowReturningCustomer(false);
    setReturningBrain(null);
  }, [tableInfo?.restaurantId, customerPhone]);

  const handleBrainReorderLast = useCallback(() => {
    const items = returningBrain?.last_order_items;
    if (!items?.length || !menu?.items) return;
    for (const row of items) {
      const id = row.id ?? row.menuItemId;
      const full = menu.items.find((m) => String(m._id) === String(id));
      if (!full || full.isAvailable === false || full.availableNow === false) continue;
      const qty = Number(row.qty ?? row.quantity ?? 1) || 1;
      addToCart(full, qty, undefined, undefined, undefined, 'reorder');
    }
    dismissReturningCustomer();
    navigate(sessionBasePath ? `${sessionBasePath}/cart` : 'cart');
  }, [returningBrain, menu?.items, addToCart, dismissReturningCustomer, navigate, sessionBasePath]);

  const handleReturningContinueMenu = useCallback(() => {
    dismissReturningCustomer();
  }, [dismissReturningCustomer]);

  const handleReturningContinueMood = useCallback(() => {
    const mood = (returningBrain?.preferred_mood || '').trim();
    if (mood) {
      setMoodSelected(mood);
      setMoodDisplayText(mood);
      setSmartBarExpanded(true);
    }
    dismissReturningCustomer();
  }, [returningBrain?.preferred_mood, dismissReturningCustomer]);

  const handleRequestBill = () => {
    if (
      deliveryOnly ||
      !tableInfo?.restaurantId ||
      !effectiveTableToken ||
      requestBillLoading ||
      requestBillSent
    )
      return;
    setRequestBillLoading(true);
    requestBill(tableInfo.restaurantId, effectiveTableToken)
      .then((data) => {
        setRequestBillSent(true);
        if (data?.requestedAt) setRequestedAtFromResponse(data.requestedAt);
      })
      .catch(() => setError('Could not send request. Try again.'))
      .finally(() => setRequestBillLoading(false));
  };

  const handleStartGroup = () => {
    if (!tableInfo?.restaurantId || groupStarting) return;
    setGroupStarting(true);
    setGroupJoinError('');
    startGroup(tableInfo.restaurantId, { tableToken: effectiveTableToken })
      .then((data) => {
        setGroupId(data.groupId);
        setJoinCode(data.joinCode || data.groupId);
        setJoinLink(data.joinLink || '');
        setIsGroupOrder(true);
        setIsGroupStarter(true);
        setGroupMemberCount(1);
      })
      .catch(() => setGroupJoinError('Could not start group order'))
      .finally(() => setGroupStarting(false));
  };

  const handleJoinByCode = () => {
    const code = (groupJoinCodeInput || '').trim().toUpperCase();
    if (!code || !tableInfo?.restaurantId) return;
    setGroupJoinError('');
    joinGroup(tableInfo.restaurantId, code)
      .then((data) => {
        setCart(data.items || []);
        setGroupMemberCount(data.memberCount ?? 1);
        setGroupId(code);
        setJoinCode(code);
        setIsGroupOrder(true);
        setIsGroupStarter(false);
        setGroupJoinCodeInput('');
      })
      .catch(() => setGroupJoinError('Invalid or expired code'));
  };

  const handleJoinByCodeFromOccupied = () => {
    const code = (groupJoinCodeInput || '').trim().toUpperCase();
    const rid = tableInfo?.restaurantId;
    if (!code || !rid) return;
    setGroupJoinError('');
    setGroupJoinFromOccupiedLoading(true);
    joinGroup(rid, code)
      .then((data) => {
        setCart(data.items || []);
        setGroupMemberCount(data.memberCount ?? 1);
        setGroupId(code);
        setJoinCode(code);
        setIsGroupOrder(true);
        setIsGroupStarter(false);
        setGroupJoinCodeInput('');
        setGroupJoinError('');
        setTableOccupied(false);
        return Promise.all([
          getPublicMenu(rid),
          getDishSummary(rid).catch(() => ({ dishSummaries: [], restaurantRating: { avgStars: 0, reviewCount: 0 } })),
        ]);
      })
      .then((result) => {
        if (!result) return;
        const [menuData, summaryData] = result;
        setMenu(menuData);
        setDishSummary(summaryData);
        const storedCustomer = loadCustomerForRestaurant(rid);
        if (storedCustomer?.phone) {
          setCustomerName(storedCustomer.name || '');
          setCustomerPhone(storedCustomer.phone || '');
        }
        setView('menu');
        navigate(`/r/${rid}/t/${effectiveTableToken}/menu`);
      })
      .catch((err) => {
        const msg = err.response?.data?.error || err.message || 'Invalid or expired code';
        setGroupJoinError(msg);
      })
      .finally(() => setGroupJoinFromOccupiedLoading(false));
  };

  const handleRecoverByPhone = () => {
    const rid = tableInfo?.restaurantId;
    const token = effectiveTableToken;
    const phone = (recoverPhone || '').trim();
    if (!rid || !token || !phone) return;
    setRecoverError('');
    setRecoverLoading(true);
    recoverSession(rid, { phone, tableToken: token })
      .then((data) => {
        if (data?.ownerToken) saveOwnerToken(rid, token, data.ownerToken);
        if (data?.sessionId) saveTableSessionId(rid, token, data.sessionId);
        if (data?.joined) {
          return identifyCustomer(rid, { phone, name: '' }).then((identifyData) => {
            if (identifyData?.customer) saveCustomerForRestaurant(rid, identifyData.customer);
          });
        }
      })
      .then(() => window.location.reload())
      .catch((err) => {
        setRecoverError(err.response?.data?.error || err.message || 'Something went wrong');
      })
      .finally(() => setRecoverLoading(false));
  };

  const handleLeaveGroup = () => {
    if (isGroupStarter && groupMemberCount > 1) {
      setError('Others are still in the group. You can leave only when they leave first.');
      return;
    }
    if (tableInfo?.restaurantId && groupId) {
      leaveGroup(tableInfo.restaurantId, groupId).catch(() => {});
    }
    setGroupId(null);
    setJoinCode('');
    setJoinLink('');
    setIsGroupOrder(false);
    setIsGroupStarter(false);
    setCart([]);
    setGroupJoinError('');
    setGroupMemberCount(1);
    setError('');
  };

  const copyJoinLink = () => {
    const path =
      tableInfo?.restaurantId && effectiveTableToken && !deliveryOnly
        ? `/r/${tableInfo.restaurantId}/t/${effectiveTableToken}`
        : window.location.pathname;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const url = origin ? `${origin}${path}?group=${groupId || joinCode}` : joinLink;
    if (url && navigator.clipboard?.writeText) navigator.clipboard.writeText(url).catch(() => {});
  };

  const handleViewOrderStatus = () => {
    if (currentOrderFromStorage) {
      setOrderResult(currentOrderFromStorage);
      setOrderStatus(currentOrderStatus);
    }
  };

  function isNaturalLanguage(query) {
    const q = (query || '').trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && /\b(mood|feel|want|craving|something|suggest|recommend|light|heavy|spicy|sweet|share|sharing|healthy|budget|under|kids|बच्चों|कुछ|दिखाओ|chahiye|wala)\b/i.test(q)) return true;
    if (q.includes('?')) return true;
    if (words.length >= 4) return true;
    return false;
  }

  const handleSmartSearch = useCallback((query) => {
    const msg = (query || '').trim();
    if (!msg || !tableInfo?.restaurantId || menuChatLoading) return;
    setMenuChatMessages((prev) => [...prev, { role: 'user', content: msg }]);
    setMenuChatLoading(true);
    const cartIds = cart.map((c) => c.menuItemId?.toString?.() ?? c._id?.toString?.()).filter(Boolean);
    const vegParam = vegFilter === 'all' ? '' : vegFilter;
    smartMenuSearch(tableInfo.restaurantId, { q: msg, cart: cartIds, veg: vegParam })
      .then((data) => {
        const suggested = data.suggestedItemIds || [];
        const upsell = data.upsellItemIds || [];
        if (suggested.length > 0) setSearchResultShownAt(Date.now());
        setMenuChatMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: data.reply || '',
            suggestedItemIds: suggested,
            upsellItemIds: upsell,
            instant: true,
          },
        ]);
      })
      .catch(() => {
        setMenuChatMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: "Sorry, I couldn't search right now. Try again or browse the menu.",
            suggestedItemIds: [],
            upsellItemIds: [],
            instant: true,
          },
        ]);
      })
      .finally(() => setMenuChatLoading(false));
  }, [tableInfo?.restaurantId, menuChatLoading, cart, vegFilter]);

  const ADD_IT_PHRASES = [
    'add it', 'add', 'yes add', 'add that', 'add to cart', 'yes', 'add both', 'add all',
    'add them', 'add these', 'sure', 'ok add', 'please add', 'add please',
  ];

  const sendMessage = (msg, opts = {}) => {
    const { silent = false } = opts;
    if (!msg || !tableInfo?.restaurantId) return;
    if (!silent && menuChatLoading) return;

    const normalizedMsg = msg.toLowerCase().replace(/\s+/g, ' ').trim();
    const isAddConfirmation = ADD_IT_PHRASES.some((p) => normalizedMsg === p || normalizedMsg.startsWith(p + ' ') || normalizedMsg.endsWith(' ' + p));
    const lastAssistantWithSuggestions = [...menuChatMessages].reverse().find(
      (m) => m.role === 'assistant' && (m.suggestedItemIds?.length > 0)
    );
    const lastSuggestedIds = lastAssistantWithSuggestions?.suggestedItemIds || [];

    if (!silent && isAddConfirmation && lastSuggestedIds.length > 0 && menu?.items?.length) {
      const itemMap = Object.fromEntries(menu.items.map((i) => [i._id?.toString(), i]));
      const toAdd = lastSuggestedIds.map((id) => itemMap[id]).filter(Boolean);
      if (toAdd.length > 0) {
        toAdd.forEach((item) => addToCart(item, 1));
        let confirmationText;
        if (toAdd.length === 1) {
          confirmationText = `Done! I've added ${toAdd[0].name} to your order.`;
        } else if (toAdd.length === 2) {
          confirmationText = `Done! I've added ${toAdd[0].name} and ${toAdd[1].name} to your order.`;
        } else {
          confirmationText = `Done! I've added ${toAdd.length} items to your order.`;
        }
        setMenuChatMessages((prev) => [
          ...prev,
          { role: 'user', content: msg },
          { role: 'assistant', content: confirmationText },
        ]);
        return;
      }
    }

    if (!silent && !isNaturalLanguage(msg)) {
      handleSmartSearch(msg);
      return;
    }

    if (!silent) {
      setMenuChatMessages((prev) => [...prev, { role: 'user', content: msg }]);
      setMenuChatLoading(true);
    }

    const cartNames = cart.map((c) => c.name).filter(Boolean);
    menuChat(tableInfo.restaurantId, msg, {
      cartItemNames: cartNames,
      cartCategories: getCartCategories(cart, menu),
      moodContext: moodDisplayText || '',
      dietaryPreference: vegFilter === 'all' ? '' : vegFilter,
    })
      .then((data) => {
        if (silent) {
          const suggested = data.suggestedItemIds || [];
          if (suggested.length > 0) setAiUpsellIds(suggested);
          return;
        }
        if (data.intent === 'place_order') {
          if (cart.length === 0) {
            setMenuChatMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                content: "Your cart is empty. Add something from the menu and then say when you're ready to order.",
              },
            ]);
            return;
          }
          if (!canPlaceOrder) {
            setMenuChatMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                content: 'Only the person who started the group can place the order.',
              },
            ]);
            return;
          }
          setMenuChatMessages((prev) => [
            ...prev,
            { role: 'assistant', content: data.reply || '' },
            {
              type: 'place_order_confirm',
              role: 'assistant',
              content: '',
              payload: { itemCount: cart.length },
            },
          ]);
          return;
        }
        const suggested = data.suggestedItemIds || [];
        if (suggested.length > 0) setSearchResultShownAt(Date.now());
        setMenuChatMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: data.reply || '',
            suggestedItemIds: suggested,
          },
        ]);
      })
      .catch(() => {
        if (!silent) {
          setMenuChatMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              content: "Sorry, I couldn't get a response. Try again or browse the menu.",
              suggestedItemIds: [],
            },
          ]);
        }
      })
      .finally(() => {
        if (!silent) setMenuChatLoading(false);
      });
  };

  const handleMenuChatSend = () => {
    const msg = menuChatInput.trim();
    if (!msg) return;
    setMenuChatInput('');
    sendMessage(msg);
  };

  // Silent AI call after order placed to curate quickAddItems (post-order upsell)
  useEffect(() => {
    const orderId = orderResult?._id?.toString?.() ?? orderResult?._id;
    if (!orderId || !menu?.aiEnabled || lastOrderIdForUpsellRef.current === orderId) return;
    const names = lastOrderedCartNamesRef.current;
    if (!names?.length) return;
    lastOrderIdForUpsellRef.current = orderId;
    lastOrderedCartNamesRef.current = null;
    const prompt = `I just ordered: ${names.join(', ')}. Suggest 3-4 complementary items.`;
    sendMessage(prompt, { silent: true });
  }, [orderResult?._id, menu?.aiEnabled]);

  const sendMessageForSmartBar = (optionalText) => {
    const msg = (optionalText != null && optionalText !== '') ? String(optionalText).trim() : menuChatInput.trim();
    if (!msg) return;
    if (optionalText != null && optionalText !== '') setMenuChatInput('');
    sendMessage(msg);
  };

  const handleQuickReply = (text) => {
    const msg = (text || '').trim();
    if (!msg) return;
    sendMessage(msg);
  };

  const handleVariantSelect = (itemId, variant) => {
    setSelectedVariantByItem((p) => ({ ...p, [itemId]: variant }));
  };

  const suggestedItems = useMemo(() => {
    const lastAssistant = [...menuChatMessages].reverse().find((m) => m.role === 'assistant' && (m.suggestedItemIds?.length > 0));
    const ids = lastAssistant?.suggestedItemIds || [];
    if (ids.length === 0 || !menu?.items?.length) return [];
    const itemMap = Object.fromEntries(menu.items.map((i) => [i._id?.toString(), i]));
    return ids.map((id) => itemMap[id]).filter(Boolean);
  }, [menuChatMessages, menu?.items]);

  const upsellItems = useMemo(() => {
    const lastAssistant = [...menuChatMessages].reverse().find((m) => m.role === 'assistant' && (m.upsellItemIds?.length > 0));
    const ids = lastAssistant?.upsellItemIds || [];
    if (ids.length === 0 || !menu?.items?.length) return [];
    const itemMap = Object.fromEntries(menu.items.map((i) => [i._id?.toString(), i]));
    return ids.map((id) => itemMap[id]).filter(Boolean);
  }, [menuChatMessages, menu?.items]);

  const handleSuggestedItemClick = (item) => {
    setActiveCategory(item.category);
    setSelectedItemDetail(item);
    setDetailSheetQty(1);
  };

  const handleMenuChatQuickAdd = (item) => {
    addToCart(item, 1);
  };

  const handleAskMoreFromSuggestions = (moodText) => {
    const firstMessage = moodText
      ? `I'm in the mood for ${moodText}, suggest something else?`
      : 'Can you suggest something else?';
    setSmartBarExpanded(true);
    setMenuChatLoading(true);
    menuChat(tableInfo.restaurantId, firstMessage, {
      cartItemNames: cart.map((c) => c.name).filter(Boolean),
      cartCategories: getCartCategories(cart, menu),
      moodContext: moodText || '',
      dietaryPreference: vegFilter === 'all' ? '' : vegFilter,
    })
      .then((data) => {
        setMenuChatMessages((prev) => [
          ...prev,
          { role: 'user', content: firstMessage },
          {
            role: 'assistant',
            content: data.reply || '',
            suggestedItemIds: data.suggestedItemIds || [],
          },
        ]);
      })
      .catch(() => setError('Could not get more suggestions'))
      .finally(() => setMenuChatLoading(false));
  };

  const canPlaceOrder = !isGroupOrder || isGroupStarter;

  const handlePlaceOrderFromChat = () => {
    handlePlaceOrder(() => {
      setMenuChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: "Order placed! You'll get updates here." },
      ]);
    });
  };

  const handlePlaceOrderCancel = () => {
    setMenuChatMessages((prev) => {
      const idx = prev.findIndex((m) => m.type === 'place_order_confirm');
      if (idx < 0) return prev;
      return [
        ...prev.slice(0, idx),
        { role: 'assistant', content: "No problem. Say when you're ready to order." },
        ...prev.slice(idx + 1),
      ];
    });
  };

  // ── Open Smart Bar chat with "next meal" suggestions (e.g. after "Enjoy your meal" notification click) ──
  const openWaiterAfterServe = useCallback(
    (orderNumber, restId) => {
      const rid = tableInfo?.restaurantId?.toString?.() || tableInfo?.restaurantId;
      if (rid != null && String(restId) !== String(rid)) return;
      if (!tableInfo?.restaurantId || !menu) return;
      setSmartBarExpanded(true);
      setMenuChatLoading(true);
      getOrderStatus(orderNumber, restId)
        .then((data) => {
          const names = data.itemNames || [];
          const prompt =
            names.length > 0
              ? `Suggest something to have next after ${names.join(', ')}.`
              : 'Suggest something to try next.';
          return menuChat(tableInfo.restaurantId, prompt, {
            cartItemNames: cart.map((c) => c.name).filter(Boolean),
            cartCategories: getCartCategories(cart, menu),
            dietaryPreference: vegFilter === 'all' ? '' : vegFilter,
          });
        })
        .then((data) => {
          setMenuChatMessages((prev) => [
            ...prev,
            { role: 'user', content: 'Suggest something to have next.' },
            {
              role: 'assistant',
              content: data.reply || '',
              suggestedItemIds: data.suggestedItemIds || [],
            },
          ]);
        })
        .catch(() => {
          setMenuChatMessages((prev) => [
            ...prev,
            { role: 'assistant', content: "Couldn't load suggestions. Try asking in the chat.", suggestedItemIds: [] },
          ]);
        })
        .finally(() => setMenuChatLoading(false));
    },
    [tableInfo?.restaurantId, menu, cart, vegFilter]
  );

  useEffect(() => {
    const onMessage = (event) => {
      const d = event.data;
      if (d?.type === 'OPEN_WAITER_AFTER_SERVE' && d.orderNumber && d.restaurantId) {
        openWaiterAfterServe(d.orderNumber, d.restaurantId);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [openWaiterAfterServe]);
  useEffect(() => {
    const openWaiter = searchParams.get('openWaiter');
    const orderNumber = searchParams.get('orderNumber');
    const restId = searchParams.get('restaurantId');
    if (openWaiter !== '1' || !orderNumber || !restId || !tableInfo?.restaurantId) return;
    const rid = tableInfo.restaurantId?.toString?.() || tableInfo.restaurantId;
    if (String(rid) !== String(restId)) return;
    const next = new URLSearchParams(searchParams);
    next.delete('openWaiter');
    next.delete('orderNumber');
    next.delete('restaurantId');
    setSearchParams(next, { replace: true });
    openWaiterAfterServe(orderNumber, restId);
  }, [searchParams, tableInfo?.restaurantId, openWaiterAfterServe, setSearchParams]);

  // ── AI Waiter nudge (meal-journey aware) ──
  const { nudge: waiterNudge, dismiss: waiterDismiss, silence: waiterSilence } = useWaiterNudge({
    cart,
    menu,
    orderResult,
    menuChatOpen: smartBarExpanded,
    searchResultShownAt,
    segment: menu?.segment ?? null,
  });
  waiterNudgeRef.current = waiterNudge;

  const handleWaiterQuickAction = (action) => {
    if (action.type === 'water_order') {
      handlePlaceWaterOrder(action.cold, waiterDismiss);
      return;
    }
    waiterDismiss();
    if (action.type === 'chat') {
      if (!menu?.aiEnabled) return;
      setSmartBarNudge({
        message: waiterNudge?.message ?? 'Not sure what to order? Ask here.',
        prompt: action.prompt?.trim() ?? '',
      });
      return;
    }
  };

  const handleStaffCall = useCallback(
    async (type) => {
      const key = type === 'waiter' ? 'waiter' : 'assistance';
      if (Date.now() < callCooldownUntil[key]) return;
      if (!tableSessionId) return;
      try {
        await callStaffFromTable(tableSessionId, type);
        setStaffCallToast(
          type === 'waiter'
            ? 'Staff has been notified — someone will be with you shortly.'
            : 'A manager has been notified.'
        );
        window.setTimeout(() => setStaffCallToast(''), 3500);
        setCallCooldownUntil((c) => ({ ...c, [key]: Date.now() + 30000 }));
      } catch (err) {
        const msg =
          err?.response?.data?.error || err?.message || 'Could not reach staff. Try again in a moment.';
        setStaffCallToast(msg);
        window.setTimeout(() => setStaffCallToast(''), 4000);
      }
    },
    [tableSessionId, callCooldownUntil]
  );

  const contextValue = {
    deliveryOnly,
    effectiveTableToken,
    tableInfo,
    menu,
    error,
    setError,
    cart,
    setCart,
    instructions,
    setCartInstruction,
    customerNote,
    setCustomerNote,
    courseOverrides,
    setCourseOverrides,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    placing,
    orderResult,
    orderStatus,
    reviewSubmitted,
    setReviewSubmitted,
    complaintView,
    setComplaintView,
    complaintSubmitted,
    setComplaintSubmitted,
    sessionOrders,
    orderType,
    setOrderType,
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
    deliveryCheckLoading,
    saveAddressChecked,
    setSaveAddressChecked,
    savedAddresses: restaurantId ? getSavedAddresses(restaurantId) : [],
    saveAddress,
    deleteSavedAddress: restaurantId ? (index) => deleteSavedAddress(restaurantId, index) : () => {},
    selectSavedAddress: (addr) => {
      if (addr) {
        setDeliveryAddress(addr.address || '');
        setDeliveryLandmark(addr.landmark || '');
        setDeliveryPinCode(addr.pinCode || '');
        setDeliveryPhone(addr.phone || '');
        setDeliveryCoords(addr.coords || null);
      }
    },
    minOrderValue,
    deliveryCharge,
    subtotal,
    total,
    canPlaceDelivery,
    canPlaceOrder,
    restaurantName,
    restaurantRating,
    welcomeBackName,
    menuSearchQuery,
    setMenuSearchQuery,
    currentOrderFromStorage,
    currentOrderStatus,
    currentOrderStatusLabel,
    handleClearCurrentOrderAndOrderAgain,
    handleCounterReset,
    requestBillLoading,
    requestBillSent,
    billRequestedAt: billRequestedAtFromServer,
    customerBill,
    refreshCustomerBill,
    requestedAt: requestedAtFromResponse ?? billRequestedAtFromServer,
    rush: menu?.rush ?? false,
    groupId,
    joinCode,
    joinLink,
    isGroupOrder,
    isGroupStarter,
    groupJoinCodeInput,
    setGroupJoinCodeInput,
    groupJoinError,
    setGroupJoinError,
    groupStarting,
    groupMemberCount,
    smartBarExpanded,
    setSmartBarExpanded,
    // #321 Bug 2: MorePage destructures `setMenuChatOpen` and calls it when Ask AI
    // is tapped. The context never provided it, so it was `undefined` and every tap
    // threw "setMenuChatOpen is not a function" — Ask AI simply did nothing.
    // Expanding the smart bar IS opening the chat on this layout; `menuChatOpen`
    // is the matching getter MorePage's siblings already read.
    menuChatOpen: smartBarExpanded,
    setMenuChatOpen: setSmartBarExpanded,
    menuChatMessages,
    menuChatInput,
    setMenuChatInput,
    menuChatLoading,
    bestsellers,
    smartBarNudge,
    setSmartBarNudge,
    aiEnabled: menu?.aiEnabled === true,
    sendMessage: sendMessageForSmartBar,
    dishSummaryMap,
    suggestionIds,
    suggestedItems,
    upsellItems,
    quickAddItems,
    tablePriceZone,
    showVariantSelector,
    getShowVariantSelectorForItem,
    getEffectiveZoneForItem,
    selectedVariantByItem,
    selectedItemDetail,
    setSelectedItemDetail,
    detailSheetQty,
    setDetailSheetQty,
    reviewModalDish,
    setReviewModalDish,
    activeCategory,
    setActiveCategory,
    vegFilter,
    setVegFilter,
    customerSuggestions,
    customer,
    usualHistory,
    usualLoading,
    handleOrderUsual,
    getEffectivePrice,
    getBasePrice,
    getVariantPrice,
    addToCart,
    handlePlaceOrder,
    handleViewBill,
    handleBillOrderMore,
    handleRequestBill,
    handlePayBillOnline,
    paymentConfig: menu?.paymentConfig,
    activeOffers: menu?.activeOffers ?? [],
    // Display cards for the menu-page offers strip. Absent unless the store is
    // opted into flags.offersOnMenu, in which case OffersStrip renders nothing.
    menuOffers: menu?.menuOffers ?? [],
    upsellConfig: menu?.upsell ?? null,
    setLastCheckoutSuggestions,
    offerCode,
    setOfferCode,
    offerId,
    setOfferId,
    sessionPaymentStatus,
    payingOnline,
    handleViewOrderStatus,
    handleStartGroup,
    handleJoinByCode,
    handleLeaveGroup,
    copyJoinLink,
    handleMenuChatSend,
    handleVariantSelect,
    handleFeedbackComplete,
    handleOrderAgain,
    handleAskMoreFromSuggestions,
    sessionBasePath,
    registerCategoryJump: setCategoryJump,
    isCounter: tableInfo?.isCounter === true,
    labels: getLabels(menu?.segment),
    takeawayEnabled: menu?.takeawayEnabled === true,
    isTakeaway,
    setIsTakeaway,
    comboTemplates,
    setComboBuilderTemplate,
    addComboTemplateToCart,
  };

  // --- Render ---
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 p-4 pb-24">
        <div className="mx-auto max-w-md space-y-4">
          <div className="skeleton h-8 w-48 rounded-lg" />
          <div className="flex gap-2 overflow-hidden">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="skeleton h-9 w-20 shrink-0 rounded-full" />
            ))}
          </div>
          {[1, 2, 3, 4].map((i) => (
            <MenuItemCardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (tableOccupied) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-6 text-center">
        <h1 className="text-xl font-semibold text-gray-900">Table is active</h1>
        <p className="mt-3 text-gray-600">
          Someone is already ordering at this table. Join them?
        </p>
        {tableInfo?.restaurantId && effectiveTableToken && (
          <div className="mt-6 w-full max-w-xs space-y-4">
            <div className="flex flex-col gap-2">
              <input
                type="tel"
                placeholder="Your phone number"
                value={recoverPhone}
                onChange={(e) => {
                  setRecoverPhone(e.target.value);
                  setRecoverError('');
                }}
                className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                disabled={recoverLoading}
              />
              <button
                type="button"
                onClick={handleRecoverByPhone}
                disabled={recoverLoading || !(recoverPhone || '').trim()}
                className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {recoverLoading ? 'Checking…' : 'Join this table'}
              </button>
              {recoverError && <p className="text-sm text-red-600">{recoverError}</p>}
            </div>
            <button
              type="button"
              onClick={() => setShowGroupCodeInput((v) => !v)}
              className="text-sm text-gray-500 underline hover:text-gray-700"
            >
              Have a group code? ▸
            </button>
            {showGroupCodeInput && (
              <div className="pt-2">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <input
                    type="text"
                    placeholder="Enter group code"
                    value={groupJoinCodeInput}
                    onChange={(e) => {
                      setGroupJoinCodeInput(e.target.value.toUpperCase());
                      setGroupJoinError('');
                    }}
                    className="max-w-[8rem] rounded-lg border border-gray-300 px-2 py-1.5 text-sm uppercase"
                    disabled={groupJoinFromOccupiedLoading}
                  />
                  <button
                    type="button"
                    onClick={handleJoinByCodeFromOccupied}
                    disabled={groupJoinFromOccupiedLoading || !(groupJoinCodeInput || '').trim()}
                    className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {groupJoinFromOccupiedLoading ? 'Joining…' : 'Join'}
                  </button>
                </div>
                {groupJoinError && <p className="mt-2 text-sm text-red-600">{groupJoinError}</p>}
                <GroupCodeInstructionCollapsible />
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (tableNotOccupied) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-6 text-center">
        <h1 className="text-xl font-semibold text-gray-900">This table is not currently in use.</h1>
        <p className="mt-3 text-gray-600">
          Please ask a staff member to activate ordering for you.
        </p>
        <p className="mt-1 text-sm text-gray-500">Staff can activate this table from the table map.</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-6 text-center">
        <p className="text-lg font-semibold text-gray-900">{loadError.message}</p>
        {loadError.canRetry && (
          <>
            <p className="mt-2 text-sm text-gray-600">Check your internet connection and try again.</p>
            <button
              type="button"
              onClick={() => {
                setLoadError(null);
                setLoading(true);
                setLoadAttempt((a) => a + 1);
              }}
              className="mt-6 min-h-[44px] rounded-xl bg-primary-600 px-6 py-3 text-sm font-medium text-white hover:bg-primary-700"
            >
              Try again
            </button>
          </>
        )}
      </div>
    );
  }

  if (error && !tableInfo) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        <div className="w-full max-w-sm rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
          {error}
        </div>
      </div>
    );
  }

  if (view === 'goodbye') {
    return (
      <GoodbyeView
        restaurantName={goodbyeRestaurantName}
        onScanAgain={() => navigate('/', { replace: true })}
        onStartNew={!goodbyeClosedOnLoad ? undefined : () => {
          // Escape hatch: forget this phone's session and ask for a fresh one.
          const rid = tableInfo?.restaurantId?._id ?? tableInfo?.restaurantId;
          // clearSession, not just the two ids: it also drops the stored order list and the
          // who-dining flag, which the new session must not inherit. The mount-time effect
          // that loaded them won't re-run, so the in-memory copies are reset here too.
          clearSession(rid, effectiveTableToken);
          setSessionOrders([]);
          setCustomerBill(null);
          setTableSessionId(null);
          setGoodbyeClosedOnLoad(false);
          setView('menu');
          setLoading(true);
          setLoadAttempt((a) => a + 1);
        }}
      />
    );
  }

  // When user clicks "View bill", we navigate to /orders; then show Orders tab (bill) instead of confirmation
  const isOnOrdersRoute = location.pathname.endsWith('/orders');
  const showQsrPickupTokenUi =
    tableInfo?.isCounter === true && menu?.segment === 'qsr';
  // Live order tracking. Both branches below return BEFORE the tabbed layout, which
  // used to hold the only <PullIndicator> — so the gesture fired here with nothing
  // drawn, on the one screen the spec names ("a diner wants to know whether their
  // order is ready"). refreshOrderStatus above is what makes the pull mean something
  // here; the indicator is what tells the diner it happened.
  if (orderResult && !isOnOrdersRoute) {
    const served = orderStatus === 'served' || orderStatus === 'delivered';
    if (showQsrPickupTokenUi) {
      return (
        <div className="min-h-screen bg-white">
          <PullIndicator state={pull.state} distance={pull.distance} />
          <TokenScreen
            order={orderResult}
            status={orderStatus || orderResult.status || 'received'}
            kioskMode={kioskMode}
            onReset={handleCounterReset}
          />
        </div>
      );
    }
    return (
      <>
        {showReadyBanner && (
          <div
            className="cinematic-enter fixed inset-x-0 top-0 z-50 flex items-center justify-between gap-3 bg-green-600 px-4 py-3 text-white shadow-lg safe-area-inset-top"
            role="alert"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xl leading-none" aria-hidden="true">🍽️</span>
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">Order Ready!</p>
                <p className="text-xs leading-tight opacity-90">
                  #{orderResult.orderNumber} is about to be served
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowReadyBanner(false)}
              className="flex-shrink-0 rounded-full bg-white/20 px-2 py-0.5 text-xs font-medium"
              aria-label="Dismiss"
            >
              OK
            </button>
          </div>
        )}
        {tableReadyBanner && (
          <div
            className="cinematic-enter fixed inset-x-0 top-0 z-50 flex items-center justify-between gap-3 bg-green-600 px-4 py-3 text-white shadow-lg safe-area-inset-top"
            role="alert"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xl leading-none" aria-hidden="true">🍽️</span>
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">Order for your table is ready!</p>
                <p className="text-xs leading-tight opacity-90">
                  #{tableReadyBanner.orderNumber}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTableReadyBanner(null)}
              className="flex-shrink-0 rounded-full bg-white/20 px-2 py-0.5 text-xs font-medium"
              aria-label="Dismiss"
            >
              OK
            </button>
          </div>
        )}
      {/* After the two banners on purpose: both are `fixed inset-x-0 top-0 z-50` and
          so is the indicator, so at equal z-index the later sibling paints on top —
          otherwise the arrow slides under a ready banner exactly when a diner is most
          likely to be pulling. */}
      <PullIndicator state={pull.state} distance={pull.distance} />
      <OrderConfirmation
        orderResult={orderResult}
        orderStatus={orderStatus}
        waveProgress={waveProgress || orderResult?.waveProgress}
        served={served}
        reviewSubmitted={reviewSubmitted}
        setReviewSubmitted={setReviewSubmitted}
        complaintView={complaintView}
        setComplaintView={setComplaintView}
        complaintSubmitted={complaintSubmitted}
        setComplaintSubmitted={setComplaintSubmitted}
        customer={customer}
        customerName={customerName}
        customerPhone={customerPhone}
        onFeedbackComplete={handleFeedbackComplete}
        onOrderAgain={(orderStatus ?? orderResult?.status) === 'rejected' ? handleClearCurrentOrderAndOrderAgain : handleOrderAgain}
        onViewBill={handleViewBill}
        sessionOrderCount={sessionOrders.length}
        quickAddItems={quickAddItems}
        onQuickAdd={(item) => addToCart(item, 1)}
        isCounter={showQsrPickupTokenUi}
        labels={getLabels(menu?.segment)}
        restaurantId={tableInfo?.restaurantId}
        restaurantName={restaurantName}
        onAskPush={(orderId, rid) => {
          setPendingPushOrderId(orderId);
          setPendingPushRestaurantId(rid ?? tableInfo?.restaurantId);
          setShowPrePermissionModal(true);
        }}
        pushRegisteredForOrderId={orderResult?._id && pushRegisteredOrderIds.has(orderResult._id) ? orderResult._id : undefined}
        isPermissionDenied={isPermissionDenied()}
        onShowRecovery={() => setShowRecoveryBanner(true)}
      />
      {tableInfo?.restaurantId && (
        <>
          <NotificationPrePermissionModal
            visible={showPrePermissionModal}
            onClose={() => {
              setShowPrePermissionModal(false);
              setPendingPushOrderId(null);
              setPendingPushRestaurantId(null);
            }}
            restaurantId={pendingPushRestaurantId ?? tableInfo.restaurantId}
            restaurantName={restaurantName}
            orderId={pendingPushOrderId}
            metadata={
              customerPhone
                ? {
                    customerPhone,
                    orderCount: sessionOrders.length,
                    ...(orderResult?.createdAt && { lastOrderedAt: orderResult.createdAt }),
                  }
                : undefined
            }
            onSuccess={() => {
              if (pendingPushOrderId) {
                setPushRegisteredOrderIds((prev) => new Set(prev).add(pendingPushOrderId));
              }
            }}
          />
          <NotificationRecoveryBanner
            visible={showRecoveryBanner}
            onDismiss={() => setShowRecoveryBanner(false)}
          />
        </>
      )}
      </>
    );
  }

  // Tabbed layout: navbar + outlet
  return (
    <CustomerSessionContext.Provider value={contextValue}>
      {showReturningCustomer && returningBrain && (
        <ReturningCustomerView
          greeting={returningBrain.greeting || returningBrain.welcome_message}
          subtext={returningBrain.subtext}
          lastOrderItems={returningBrain.last_order_items}
          preferredMood={returningBrain.preferred_mood}
          restaurantName={restaurantName}
          showMoodShortcut={menu?.aiEnabled === true && !!(returningBrain.preferred_mood || '').trim()}
          onReorderLast={handleBrainReorderLast}
          onContinueMenu={handleReturningContinueMenu}
          onContinueWithMood={handleReturningContinueMood}
        />
      )}
      {/* ── Order-ready banner ── */}
      {showReadyBanner && (
        <div
          className="cinematic-enter fixed inset-x-0 top-0 z-50 flex items-center justify-between gap-3 bg-green-600 px-4 py-3 text-white shadow-lg safe-area-inset-top"
          role="alert"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xl leading-none" aria-hidden="true">🍽️</span>
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight">Order Ready!</p>
              <p className="text-xs leading-tight opacity-90">
                {orderResult?.orderNumber
                  ? `#${orderResult.orderNumber} is about to be served`
                  : 'Your order is about to be served'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowReadyBanner(false)}
            className="flex-shrink-0 rounded-full bg-white/20 px-2 py-0.5 text-xs font-medium"
            aria-label="Dismiss"
          >
            OK
          </button>
        </div>
      )}
      {tableReadyBanner && (
        <div
          className="cinematic-enter fixed inset-x-0 top-0 z-50 flex items-center justify-between gap-3 bg-green-600 px-4 py-3 text-white shadow-lg safe-area-inset-top"
          role="alert"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xl leading-none" aria-hidden="true">🍽️</span>
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight">Order for your table is ready!</p>
              <p className="text-xs leading-tight opacity-90">
                #{tableReadyBanner.orderNumber}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTableReadyBanner(null)}
            className="flex-shrink-0 rounded-full bg-white/20 px-2 py-0.5 text-xs font-medium"
            aria-label="Dismiss"
          >
            OK
          </button>
        </div>
      )}
      {/* After the two banners on purpose: both are `fixed inset-x-0 top-0 z-50` and so
          is the indicator, so at equal z-index the later sibling paints on top. Rendered
          first, the arrow slid underneath them. */}
      <PullIndicator state={pull.state} distance={pull.distance} />
      <ReviewModal dish={reviewModalDish} onClose={() => setReviewModalDish(null)} />
      <CategoryJumpSheet
        open={categorySheetOpen}
        categories={categoryJump?.categories ?? []}
        activeCategory={activeCategory}
        onJump={(cat) => categoryJump?.jumpTo?.(cat)}
        onClose={() => setCategorySheetOpen(false)}
      />
      <ItemDetailSheet
        item={selectedItemDetail}
        effectivePrice={selectedItemDetail ? getEffectivePrice(selectedItemDetail) : 0}
        quantity={detailSheetQty}
        instructionValue={
          selectedItemDetail
            ? instructions[selectedItemDetail._id?.toString?.() ?? selectedItemDetail._id] || ''
            : ''
        }
        selectedVariant={
          selectedItemDetail
            ? selectedVariantByItem[selectedItemDetail._id?.toString?.() ?? selectedItemDetail._id]
            : null
        }
        showVariantSelector={selectedItemDetail ? getShowVariantSelectorForItem(selectedItemDetail) : false}
        priceForVariant={selectedItemDetail ? (v) => getVariantPrice(selectedItemDetail, v) : undefined}
        isSuggested={
          selectedItemDetail &&
          suggestionIds.has(selectedItemDetail._id?.toString?.() ?? selectedItemDetail._id)
        }
        onQuantityChange={setDetailSheetQty}
        onInstructionChange={(id, value) => setCartInstruction(id, value)}
        onVariantSelect={handleVariantSelect}
        onAddToCart={(item, qty, explicitPrice, variantKey, variantLabel, selectedModifiers) => {
          addToCart(item, qty, explicitPrice, variantKey, variantLabel, undefined, selectedModifiers);
          setSelectedItemDetail(null);
        }}
        onClose={() => setSelectedItemDetail(null)}
        restaurantId={tableInfo?.restaurantId}
        upsellConfig={menu?.upsell ?? null}
      />
      <div
        /* pb accounts for BottomNav + the floating staff-call bar above it; without the
           extra room that bar sits on top of the last menu row. */
        className={`min-h-screen bg-gray-50 ${isCounterRoute ? 'pb-24' : cart.length > 0 && !location.pathname.endsWith('/cart') ? 'pb-52' : 'pb-36'}`}
      >
        {menu?.rush && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-center text-sm text-amber-900">
            High demand — kitchen is working through orders; your order may take a bit longer.
          </div>
        )}
        {tableInfo?.restaurantId && menu && waiterNudge?.primaryAction?.type === 'water_order' && (
          <WaterNudgeBanner
            onCold={() => handlePlaceWaterOrder(true, waiterDismiss)}
            onRoomTemp={() => handlePlaceWaterOrder(false, waiterDismiss)}
            onDismiss={waiterDismiss}
          />
        )}
        <Outlet />
      </div>
      {isCounterRoute && myOrdersCount > 0 && !showMyOrders && (
        <button
          type="button"
          onClick={() => { setMyOrdersCount(getOrders(tableInfo.restaurantId).length); setShowMyOrders(true); }}
          className="fixed right-4 top-4 z-40 flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-stone-800 shadow-lg ring-1 ring-stone-200"
          aria-label={`My orders (${myOrdersCount})`}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
            <path d="M3 6h18" />
            <path d="M16 10a4 4 0 0 1-8 0" />
          </svg>
          My orders
          <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-primary-600 px-1.5 text-xs font-bold text-white">{myOrdersCount}</span>
        </button>
      )}
      {showMyOrders && (
        <MyOrders restaurantId={tableInfo?.restaurantId} onClose={() => setShowMyOrders(false)} />
      )}
      {tableInfo?.restaurantId && menu && (
        <>
          <NotificationPrePermissionModal
            visible={showPrePermissionModal}
            onClose={() => {
              if (pushModalFromWelcomeStrip && typeof localStorage !== 'undefined') {
                localStorage.setItem(getIOSFirstStandaloneKey(), '1');
                setPushModalFromWelcomeStrip(false);
              }
              setShowPrePermissionModal(false);
              setPendingPushOrderId(null);
              setPendingPushRestaurantId(null);
            }}
            restaurantId={pendingPushRestaurantId ?? tableInfo.restaurantId}
            restaurantName={restaurantName}
            orderId={pendingPushOrderId}
            metadata={
              customerPhone
                ? {
                    customerPhone,
                    orderCount: sessionOrders.length,
                    ...(orderResult?.createdAt && { lastOrderedAt: orderResult.createdAt }),
                  }
                : undefined
            }
            onSuccess={() => {
              if (pushModalFromWelcomeStrip && typeof localStorage !== 'undefined') {
                localStorage.setItem(getIOSFirstStandaloneKey(), '1');
                setPushModalFromWelcomeStrip(false);
              }
              if (pendingPushOrderId) {
                setPushRegisteredOrderIds((prev) => new Set(prev).add(pendingPushOrderId));
              }
            }}
          />
          <NotificationRecoveryBanner
            visible={showRecoveryBanner}
            onDismiss={() => setShowRecoveryBanner(false)}
          />
          {showIOSWelcomeStrip && tableInfo?.restaurantId && menu && typeof Notification !== 'undefined' && Notification.permission === 'default' && (
            <div className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-md rounded-xl border border-primary-200 bg-white p-4 shadow-lg safe-area-inset-bottom">
              <p className="mb-3 text-sm font-medium text-gray-900">You&apos;re in! Tap below to get notified when your order is ready.</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowIOSWelcomeStrip(false);
                    setPendingPushOrderId(null);
                    setPendingPushRestaurantId(tableInfo.restaurantId);
                    setPushModalFromWelcomeStrip(true);
                    setShowPrePermissionModal(true);
                  }}
                  className="flex-1 rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white"
                >
                  Notify me
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof localStorage !== 'undefined') localStorage.setItem(getIOSFirstStandaloneKey(), '1');
                    setShowIOSWelcomeStrip(false);
                  }}
                  className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600"
                >
                  Maybe later
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {comboBuilderTemplate && tableInfo?.restaurantId && (
        <ComboBuilder
          template={comboBuilderTemplate}
          restaurantId={tableInfo.restaurantId}
          onAddToCart={addComboTemplateToCart}
          onClose={() => setComboBuilderTemplate(null)}
        />
      )}
      {/* Cart strip fixed above bottom nav when cart has items; Order → cart page */}
      {!isCounterRoute && cart.length > 0 && !location.pathname.endsWith('/cart') && (
        <div
          className="fixed left-0 right-0 z-30 flex items-center justify-between gap-3 border-t border-gray-200 bg-white px-4 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.08)]"
          style={{ bottom: 'calc(3.5rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-gray-900">
              {cart.length} {cart.length === 1 ? 'item' : 'items'}
            </p>
            <p className="text-xs text-gray-500">₹{subtotal.toLocaleString('en-IN')}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate(sessionBasePath ? `${sessionBasePath}/cart` : 'cart')}
            className="shrink-0 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-primary-700 transition-colors"
          >
            Order
          </button>
        </div>
      )}
      {upsellSuggestion && (
        <UpsellCard
          triggerItemName={upsellSuggestion.triggerItemName}
          triggerItemSpiceLevel={menu?.items?.find((i) => (i._id?.toString?.() ?? i._id) === upsellSuggestion.triggerItemId)?.spiceLevel}
          suggestions={upsellSuggestion.suggestions}
          aggressiveness={menu?.upsell?.aggressiveness ?? 'moderate'}
          moodSelected={moodSelected}
          isReturningCustomer={(usualHistory?.items?.length ?? 0) > 0}
          usualHistoryIds={new Set((usualHistory?.items || []).map((h) => h.menuItemId?.toString?.() ?? h.menuItemId))}
          vegFilter={vegFilter}
          onAdd={(item) => {
            if (tableInfo?.restaurantId) {
              trackUpsell(tableInfo.restaurantId, {
                type: 'accepted',
                triggerItemId: upsellSuggestion.triggerItemId,
                suggestedItemId: item._id ?? item.menuItemId,
                source: 'pairing',
              });
            }
            addToCart(item, 1, undefined, undefined, undefined, 'upsell');
            setUpsellSuggestion(null);
          }}
          onDismiss={() => {
            if (tableInfo?.restaurantId && upsellSuggestion.triggerItemId) {
              trackUpsell(tableInfo.restaurantId, {
                type: 'dismissed',
                triggerItemId: upsellSuggestion.triggerItemId,
                source: 'pairing',
              });
            }
            setUpsellSuggestion(null);
          }}
        />
      )}
      {postServeToast && (
        <div
          className="cinematic-enter fixed inset-x-0 z-40 border-t border-gray-200 bg-white shadow-xl px-4 py-3"
          style={{ bottom: 'calc(3.5rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <p className="text-sm font-semibold text-gray-900 mb-2">How was your meal? 😊</p>
          <p className="text-xs text-gray-500 mb-3">Ready for dessert or another round?</p>
          <div className="flex gap-2">
            {postServeToast.map((item) => (
              <button
                key={item._id ?? item.menuItemId}
                type="button"
                onClick={() => {
                  addToCart(item, 1, undefined, undefined, undefined, 'upsell');
                  setPostServeToast(null);
                }}
                className="flex-1 rounded-xl border border-primary-200 bg-primary-50 px-3 py-2 text-xs font-semibold text-primary-700"
              >
                + {item.name} ₹{item.price}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPostServeToast(null)}
              className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-500"
            >
              Skip
            </button>
          </div>
        </div>
      )}
      {!isCounterRoute && !deliveryOnly && tableSessionId && !location.pathname.endsWith('/cart') && !location.pathname.endsWith('/orders') && !location.pathname.endsWith('/more') && (
        <>
          {staffCallToast && (
            <div
              className="fixed inset-x-3 z-[42] rounded-xl bg-gray-900 px-3 py-2.5 text-center text-sm font-medium text-white shadow-lg"
              style={{
                bottom:
                  cart.length > 0 && !location.pathname.endsWith('/cart')
                    ? 'calc(10.75rem + env(safe-area-inset-bottom, 0px))'
                    : 'calc(7.5rem + env(safe-area-inset-bottom, 0px))',
              }}
              role="status"
            >
              {staffCallToast}
            </div>
          )}
          <div
            className="fixed left-2 right-2 z-[38] flex gap-2 overflow-x-clip"
            style={{
              bottom:
                cart.length > 0 && !location.pathname.endsWith('/cart')
                  ? 'calc(7.75rem + env(safe-area-inset-bottom, 0px))'
                  : 'calc(4.5rem + env(safe-area-inset-bottom, 0px))',
            }}
          >
            <button
              type="button"
              disabled={Date.now() < callCooldownUntil.waiter}
              onClick={() => handleStaffCall('waiter')}
              className="min-w-0 flex-1 truncate rounded-xl border border-primary-200 bg-white px-2 py-2.5 text-xs font-semibold text-primary-800 shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
            >
              {Date.now() < callCooldownUntil.waiter
                ? `Call waiter (${Math.ceil((callCooldownUntil.waiter - Date.now()) / 1000)}s)`
                : 'Call waiter'}
            </button>
            <button
              type="button"
              disabled={Date.now() < callCooldownUntil.assistance}
              onClick={() => handleStaffCall('assistance')}
              className="min-w-0 flex-1 truncate rounded-xl border border-amber-200 bg-amber-50 px-2 py-2.5 text-xs font-semibold text-amber-900 shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
            >
              {Date.now() < callCooldownUntil.assistance
                ? `Assistance (${Math.ceil((callCooldownUntil.assistance - Date.now()) / 1000)}s)`
                : 'Need assistance'}
            </button>
            {menu?.settings?.categoryJumpBar === true && categoryJump?.categories?.length > 0 && (
              <button
                type="button"
                onClick={() => setCategorySheetOpen(true)}
                className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-2 py-2.5 text-xs font-semibold text-gray-800 shadow-sm"
              >
                <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
                Menu
              </button>
            )}
          </div>
        </>
      )}
      {!isCounterRoute && (
        <BottomNav cartCount={cart.length} sessionBasePath={sessionBasePath} />
      )}
    </CustomerSessionContext.Provider>
  );
}
