/**
 * @deprecated Legacy menu page. No route references this file; SessionRoutes uses MenuTab only.
 * Kept for reference; remove in a follow-up PR after Smart Bar validation.
 */
import { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  resolveTable,
  startTableSession,
  getPublicMenu,
  getDishSummary,
  getMoodSuggestions,
  identifyCustomer,
  getCustomerSuggestions,
  menuChat,
  requestBill,
  getSessionStatus,
  startGroup,
  getGroupCart,
  joinGroup,
  leaveGroup,
  updateGroupCart,
  placeOrder,
  getOrderStatus,
} from '@/api.js';
import {
  saveCurrentOrder,
  loadCurrentOrder,
  clearCurrentOrder,
  loadSession,
  addOrderToSession,
  clearSession,
  saveTableSessionId,
  loadTableSessionId,
  clearTableSessionId,
  clearOwnerToken,
  saveWhoDiningDone,
  loadWhoDiningDone,
  isFreshSessionEntry,
  saveCustomerForRestaurant,
  loadCustomerForRestaurant,
} from './orderStorage.js';
import { subscribeOrderStatus, subscribeTableSession, subscribeGroupCart } from './orderSocket.js';
import { tryRegisterPushForOrder } from './utils/push.js';
import { sortMenuCategories } from './utils/categoryOrder.js';
import { MOOD_OPTIONS, RECOMMENDED_CATEGORY, ALL_CATEGORY, getCafeCategoryPriority } from './constants/menu.js';
import {
  WhoDiningModal,
  GoodbyeView,
  OrderConfirmation,
  CinematicWhoDiningView,
  CinematicMoodView,
  CinematicSuggestionsView,
  BillView,
  MenuHeader,
  BannerCarousel,
  VegFilter,
  GroupOrderBanner,
  GroupOrderJoin,
  GroupCodeInstructionCollapsible,
  DeliverySection,
  MenuCategoryTabs,
  MenuItemCard,
  ItemDetailSheet,
  ReviewModal,
  MenuChatDrawer,
  BombIcon,
  CartFooter,
  RecommendedStrip,
} from './components/menu/index.js';
import { getCartCategories } from './hooks/useWaiterNudge.js';
import ReturningCustomerView from './components/returning/ReturningCustomerView.jsx';

/** A valid mobile = at least 10 digits (ignores spaces / +country prefix punctuation). */
function isValidMobile(phone) {
  return (phone || '').replace(/\D/g, '').length >= 10;
}

export default function MenuPage({ deliveryOnly = false } = {}) {
  const { restaurantId, tableToken } = useParams();
  const effectiveTableToken = deliveryOnly ? 'delivery' : tableToken;
  const [tableInfo, setTableInfo] = useState(null);
  const [menu, setMenu] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cart, setCart] = useState([]);
  const [instructions, setInstructions] = useState({});
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [placing, setPlacing] = useState(false);
  const [orderResult, setOrderResult] = useState(null);
  const [orderStatus, setOrderStatus] = useState(null);
  const [waveProgress, setWaveProgress] = useState(null);
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [complaintView, setComplaintView] = useState(false);
  const [complaintSubmitted, setComplaintSubmitted] = useState(false);
  const [view, setView] = useState('menu');
  const [showWhoDiningModal, setShowWhoDiningModal] = useState(false);
  const [customer, setCustomer] = useState(null);
  const [welcomeBackName, setWelcomeBackName] = useState('');
  const [whoDiningLoading, setWhoDiningLoading] = useState(false);
  const [customerSuggestions, setCustomerSuggestions] = useState([]);
  const [menuSearchQuery, setMenuSearchQuery] = useState('');
  const [goodbyeRestaurantName, setGoodbyeRestaurantName] = useState('');
  const [startAttempt, setStartAttempt] = useState(0);
  const [sessionOrders, setSessionOrders] = useState([]);
  const [orderType, setOrderType] = useState(deliveryOnly ? 'delivery' : 'dine_in');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryLandmark, setDeliveryLandmark] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [moodSelected, setMoodSelected] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [vegFilter, setVegFilter] = useState('all');
  const [dishSummary, setDishSummary] = useState({
    dishSummaries: [],
    restaurantRating: { avgStars: 0, reviewCount: 0 },
  });
  const [reviewModalDish, setReviewModalDish] = useState(null);
  const [selectedItemDetail, setSelectedItemDetail] = useState(null);
  const [detailSheetQty, setDetailSheetQty] = useState(1);
  const [menuChatOpen, setMenuChatOpen] = useState(false);
  const [menuChatMessages, setMenuChatMessages] = useState([]);
  const [menuChatLoading, setMenuChatLoading] = useState(false);
  const [menuChatInput, setMenuChatInput] = useState('');
  const [moodSuggestions, setMoodSuggestions] = useState([]);
  const [moodDisplayText, setMoodDisplayText] = useState('');
  const [returningBrain, setReturningBrain] = useState(null);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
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
  const [tableNotOccupied, setTableNotOccupied] = useState(false);
  const [sessionStartedByMe, setSessionStartedByMe] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [requestBillLoading, setRequestBillLoading] = useState(false);
  const [requestBillSent, setRequestBillSent] = useState(false);
  const [billRequestedAtFromServer, setBillRequestedAtFromServer] = useState(null);
  const [requestedAtFromResponse, setRequestedAtFromResponse] = useState(null);
  const [selectedVariantByItem, setSelectedVariantByItem] = useState({});
  const pollRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (view !== 'bill' || !tableInfo?.restaurantId || !effectiveTableToken) return;
    getSessionStatus(tableInfo.restaurantId, effectiveTableToken)
      .then((data) => setBillRequestedAtFromServer(data?.billRequestedAt ?? null))
      .catch(() => {});
  }, [view, tableInfo?.restaurantId, effectiveTableToken]);

  const tablePriceZone =
    tableInfo?.isAc === true ? 'ac' : tableInfo?.isAc === false ? 'non_ac' : null;
  const showVariantSelector = tablePriceZone == null;

  const getEffectivePrice = (item) => {
    if (!item) return 0;
    const pv = Array.isArray(item.priceVariants) ? item.priceVariants : [];
    if (!pv.length) return Number(item.price) || 0;
    if (tablePriceZone === 'ac') {
      const acVariant = pv.find((v) => v?.key === 'ac');
      return acVariant != null && acVariant.price != null ? Number(acVariant.price) : Number(item.price) || 0;
    }
    if (tablePriceZone === 'non_ac') {
      const nonAc = pv.find((v) => v?.key === 'non_ac' || v?.key === 'default');
      return nonAc != null && nonAc.price != null ? Number(nonAc.price) : Number(item.price) || 0;
    }
    const sel = selectedVariantByItem[item._id?.toString?.() ?? item._id];
    if (sel && sel.price != null) return Number(sel.price);
    const first = pv[0];
    return first != null && first.price != null ? Number(first.price) : Number(item.price) || 0;
  };

  const addToCart = (item, qty = 1, explicitPrice, variantKey, variantLabel) => {
    const price = explicitPrice != null ? explicitPrice : getEffectivePrice(item);
    const id = item._id?.toString?.() ?? item._id;
    const resolvedVariantKey = variantKey ?? (tablePriceZone === 'ac' ? 'ac' : tablePriceZone === 'non_ac' ? 'non_ac' : null) ?? selectedVariantByItem[id]?.key ?? null;
    const resolvedVariantLabel = variantLabel ?? selectedVariantByItem[id]?.label ?? (tablePriceZone === 'ac' ? 'AC' : tablePriceZone === 'non_ac' ? 'Non-AC' : null);
    const buildNextCart = (prev) => {
      const next = [...prev];
      const idx = next.findIndex(
        (c) => (c.menuItemId?.toString?.() ?? c.menuItemId) === id && (c.variantKey ?? null) === (resolvedVariantKey ?? null)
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
          variantKey: resolvedVariantKey ?? undefined,
          variantLabel: resolvedVariantLabel ?? undefined,
          imageUrl: item.imageUrl,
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
    setCart((prev) => buildNextCart(prev));
  };

  const setCartInstruction = (menuItemId, text) => {
    setInstructions((p) => ({ ...p, [menuItemId]: text }));
  };

  const subtotal = cart.reduce((sum, c) => sum + c.price * c.quantity, 0);
  const deliveryCharge =
    orderType === 'delivery' && menu?.deliveryCharge ? Number(menu.deliveryCharge) : 0;
  const minOrderValue =
    orderType === 'delivery' && menu?.minOrderValue ? Number(menu.minOrderValue) : 0;
  // Owner setting: whether name+mobile are mandatory before ordering on the PWA.
  const customerCaptureMandatory =
    (menu?.settings?.pwaCustomerCapture ?? 'optional') === 'mandatory';
  const total = subtotal + deliveryCharge;
  const canPlaceDelivery =
    orderType !== 'delivery' || (deliveryAddress.trim() && subtotal >= minOrderValue);

  // --- Data loading & sync ---
  useEffect(() => {
    if (!restaurantId) {
      setError('Invalid link');
      setLoading(false);
      return;
    }
    if (deliveryOnly) {
      getPublicMenu(restaurantId)
        .then((menuData) => {
          if (!menuData.deliveryEnabled) {
            setError('Delivery is not available for this restaurant.');
            return;
          }
          setTableInfo({
            restaurantId,
            restaurantName: menuData.restaurantName,
          });
          setMenu(menuData);
          setDishSummary({ dishSummaries: [], restaurantRating: { avgStars: 0, reviewCount: 0 } });
          const storedCustomer = loadCustomerForRestaurant(restaurantId);
          if (storedCustomer?.phone) {
            setCustomerName(storedCustomer.name || '');
            setCustomerPhone(storedCustomer.phone || '');
          }
          if (isFreshSessionEntry()) {
            setView('whoDining');
          } else if (loadWhoDiningDone(restaurantId, 'delivery')) {
            setView('menu');
          } else {
            setView('whoDining');
          }
        })
        .catch((err) => {
          setError(err.response?.status === 404 ? 'Restaurant not found' : 'Failed to load');
        })
        .finally(() => setLoading(false));
      return;
    }
    if (!tableToken) {
      setError('Invalid link');
      setLoading(false);
      return;
    }
    resolveTable(tableToken)
      .then((data) => {
        setTableInfo(data);
        const rid = data?.restaurantId?._id ?? data?.restaurantId;
        const storedSessionId = rid ? loadTableSessionId(rid, tableToken) : null;
        return startTableSession(tableToken, null, storedSessionId).then((sessionRes) => ({ ...data, sessionRes }));
      })
      .then(({ restaurantId: rid, restaurantName, sessionRes }) => {
        if (sessionRes?.closed === true) {
          // Settled session: say goodbye and store nothing.
          setGoodbyeRestaurantName(restaurantName ?? '');
          setView('goodbye');
          setLoading(false);
          return;
        }
        const groupParam = searchParams.get('group')?.trim();
        if (sessionRes.started === true) {
          saveTableSessionId(rid, tableToken, sessionRes.sessionId);
        }
        const isResume =
          sessionRes.started === false &&
          !groupParam &&
          sessionRes?.sessionId != null &&
          loadTableSessionId(rid, tableToken) === String(sessionRes.sessionId);
        if (sessionRes.started === false && !groupParam && !isResume) {
          setTableOccupied(true);
          setLoading(false);
          return;
        }
        setSessionStartedByMe(sessionRes.started === true);
        return Promise.all([
          getPublicMenu(rid),
          getDishSummary(rid).catch(() => ({
            dishSummaries: [],
            restaurantRating: { avgStars: 0, reviewCount: 0 },
          })),
        ]);
      })
      .then((result) => {
        if (!result) return;
        const [menuData, summaryData] = result;
        setMenu(menuData);
        setDishSummary(summaryData);
        const storedCustomer = loadCustomerForRestaurant(restaurantId);
        if (storedCustomer?.phone) {
          setCustomerName(storedCustomer.name || '');
          setCustomerPhone(storedCustomer.phone || '');
        }
        if (isFreshSessionEntry()) {
          setView('whoDining');
        } else if (loadWhoDiningDone(rid, tableToken)) {
          setView('menu');
        } else {
          setView('whoDining');
        }
      })
      .catch((err) => {
        if (err.response?.status === 403 && err.response?.data?.error === 'TABLE_NOT_OCCUPIED') {
          setTableNotOccupied(true);
        } else {
          setError(err.response?.status === 404 ? 'Invalid or expired QR' : 'Failed to load');
        }
      })
      .finally(() => setLoading(false));
  }, [restaurantId, tableToken, deliveryOnly, startAttempt]);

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
    if (stored) {
      setCustomerName(stored.name || '');
      setCustomerPhone(stored.phone || '');
    }
  }, [tableInfo?.restaurantId]);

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
    if (!tableInfo?.restaurantId || !customer?.phone || view !== 'menu') {
      setCustomerSuggestions([]);
      return;
    }
    getCustomerSuggestions(tableInfo.restaurantId, customer.phone)
      .then((data) => setCustomerSuggestions(data.suggestions || []))
      .catch(() => setCustomerSuggestions([]));
  }, [tableInfo?.restaurantId, customer?.phone, view]);

  useEffect(() => {
    const items = menu?.items || [];
    const q = (menuSearchQuery || '').trim().toLowerCase();
    let filtered =
      q === ''
        ? items
        : items.filter(
            (item) =>
              (item.name && item.name.toLowerCase().includes(q)) ||
              (item.description && item.description.toLowerCase().includes(q))
          );
    if (vegFilter === 'veg') filtered = filtered.filter((item) => item.isVeg !== false);
    else if (vegFilter === 'non_veg') filtered = filtered.filter((item) => item.isVeg === false);
    else if (vegFilter === 'jain') filtered = filtered.filter((item) => item.isJain === true);
    else if (vegFilter === 'vegan') filtered = filtered.filter((item) => item.isVegan === true);
    const byCat = filtered.reduce((acc, item) => {
      (acc[item.category] = acc[item.category] || []).push(item);
      return acc;
    }, {});
    const keys = Object.keys(byCat);
    const validKeys = keys.length > 0 ? [ALL_CATEGORY, ...keys] : [];
    if (customerSuggestions.length > 0) validKeys.push(RECOMMENDED_CATEGORY);
    if (validKeys.length === 0) {
      setActiveCategory('');
      return;
    }
    setActiveCategory((prev) => {
      if (!prev || !validKeys.includes(prev)) return validKeys[0];
      return prev;
    });
  }, [menu?.items, menuSearchQuery, customerSuggestions.length, vegFilter]);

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
      }
    });
    return cleanup;
  }, [orderResult?._id]);

  useEffect(() => {
    if (!orderResult?.orderNumber || !orderResult?.restaurantId) return;
    const poll = () => {
      getOrderStatus(orderResult.orderNumber, orderResult.restaurantId)
        .then((data) => {
          setOrderStatus(data.status);
          if (data.status === 'cancelled') {
            clearCurrentOrder(orderResult.restaurantId, orderResult.tableToken);
            setOrderResult(null);
          }
        })
        .catch(() => {});
    };
    poll();
    pollRef.current = setInterval(poll, 12000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [orderResult?.orderNumber, orderResult?.restaurantId, orderResult?.tableToken]);

  useEffect(() => {
    if (!tableInfo?.restaurantId || (!deliveryOnly && !tableInfo?.tableId) || !effectiveTableToken) return;
    const cleanup = subscribeTableSession(
      tableInfo.restaurantId,
      tableInfo.tableId,
      (payload) => {
        if (tableInfo?.restaurantId && effectiveTableToken) {
          clearSession(tableInfo.restaurantId, effectiveTableToken);
        }
        setSessionOrders([]);
        setGoodbyeRestaurantName(payload?.restaurantName ?? tableInfo?.restaurantName ?? '');
        setView('goodbye');
      }
    );
    return cleanup;
  }, [tableInfo?.restaurantId, tableInfo?.tableId, tableInfo?.restaurantName, effectiveTableToken, deliveryOnly]);

  const [currentOrderFromStorage, setCurrentOrderFromStorage] = useState(null);
  const [currentOrderStatus, setCurrentOrderStatus] = useState(null);
  useEffect(() => {
    if (view !== 'menu' || !tableInfo?.restaurantId || !effectiveTableToken || orderResult) {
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
    const poll = () => {
      getOrderStatus(stored.orderNumber, stored.restaurantId)
        .then((data) => setCurrentOrderStatus(data.status))
        .catch(() => setCurrentOrderStatus(null));
    };
    poll();
    const interval = setInterval(poll, 10000);
    return () => clearInterval(interval);
  }, [view, tableInfo?.restaurantId, effectiveTableToken, orderResult]);

  // --- Handlers ---
  const handlePlaceOrder = () => {
    if (!tableInfo || cart.length === 0) return;
    if (orderType === 'delivery') {
      if (!deliveryAddress.trim()) {
        setError('Please enter delivery address');
        return;
      }
      if (subtotal < minOrderValue) {
        setError(`Minimum order value is ₹${minOrderValue}`);
        return;
      }
    }
    // Mandatory customer capture: require name + a valid mobile before ordering.
    if (customerCaptureMandatory && (!customerName.trim() || !isValidMobile(customerPhone))) {
      setError('Please add your name and mobile number to place the order');
      setShowWhoDiningModal(true);
      return;
    }
    setError('');
    setPlacing(true);
    const payload = {
      restaurantId: tableInfo.restaurantId,
      orderType,
      items: cart.map((c) => ({
        menuItemId: c.menuItemId,
        quantity: c.quantity,
        price: c.price,
        variantKey: c.variantKey ?? undefined,
        variantLabel: c.variantLabel ?? undefined,
        instructions:
          instructions[c.menuItemId?.toString?.() ?? c.menuItemId] ?? c.instructions ?? undefined,
      })),
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      moodSelected: moodSelected.trim() || undefined,
    };
    if (customer?._id) payload.customerId = customer._id;
    if (orderType === 'dine_in') {
      payload.tableToken = effectiveTableToken === 'delivery' ? undefined : tableToken;
    } else {
      payload.delivery = {
        address: deliveryAddress.trim(),
        landmark: deliveryLandmark.trim() || undefined,
        phone: deliveryPhone.trim() || customerPhone.trim() || undefined,
      };
    }
    placeOrder(payload)
      .then((data) => {
        if (data.error) throw new Error(data.error);
        const orderWithToken = { ...data, tableToken: data.tableToken ?? effectiveTableToken };
        setOrderResult(orderWithToken);
        saveCurrentOrder(tableInfo.restaurantId, effectiveTableToken, orderWithToken, tableInfo);
        const session = addOrderToSession(tableInfo.restaurantId, effectiveTableToken, orderWithToken, tableInfo);
        setSessionOrders(session.orders || []);
        setCart([]);
        setInstructions({});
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
      })
      .catch((err) => setError(err.message || 'Order failed'))
      .finally(() => setPlacing(false));
  };

  const handleWhoDiningContinue = () => {
    if (!tableInfo?.restaurantId || !customerPhone?.trim()) return;
    setError('');
    setWhoDiningLoading(true);
    identifyCustomer(tableInfo.restaurantId, { phone: customerPhone.trim(), name: customerName.trim() })
      .then((data) => {
        setCustomer(data.customer);
        saveCustomerForRestaurant(tableInfo.restaurantId, data.customer);
        setCustomerName(data.customer?.name ?? customerName);
        setCustomerPhone(data.customer?.phone ?? customerPhone);
        if (data.isReturning && data.customer?.name) setWelcomeBackName(data.customer.name);
        else setWelcomeBackName('');
        const b = data?.brain;
        const showReturning =
          menu?.repeatCustomer === true &&
          b &&
          Array.isArray(b.last_order_items) &&
          b.last_order_items.length > 0 &&
          (b.is_returning_customer === true || (b.visit_count ?? 0) > 1);
        if (showReturning) {
          setReturningBrain(b);
          setShowWhoDiningModal(false);
          saveWhoDiningDone(tableInfo.restaurantId, effectiveTableToken);
          setView('returning');
          return;
        }
        setReturningBrain(null);
        setShowWhoDiningModal(false);
        saveWhoDiningDone(tableInfo.restaurantId, effectiveTableToken);
        if (menu?.moodEnabled) {
          setView('mood');
        } else {
          setView('menu');
        }
      })
      .catch((err) => setError(err.response?.data?.error || 'Something went wrong'))
      .finally(() => setWhoDiningLoading(false));
  };

  const handleWhoDiningSkip = () => {
    setCustomer(null);
    setWelcomeBackName('');
    setShowWhoDiningModal(false);
    saveWhoDiningDone(tableInfo.restaurantId, effectiveTableToken);
    if (menu?.moodEnabled) {
      setView('mood');
    } else {
      setView('menu');
    }
  };

  const handleFeedbackComplete = () => {
    if (orderResult?.restaurantId && (orderResult?.tableToken ?? effectiveTableToken)) {
      clearCurrentOrder(orderResult.restaurantId, orderResult.tableToken ?? effectiveTableToken);
    }
    setOrderResult(null);
    setOrderStatus(null);
    setReviewSubmitted(false);
    setComplaintView(false);
    setComplaintSubmitted(false);
  };

  const handleOrderAgain = () => {
    setOrderResult(null);
    setOrderStatus(null);
    setReviewSubmitted(false);
    setComplaintView(false);
    setComplaintSubmitted(false);
  };

  const handleViewBill = () => setView('bill');
  const handleBillOrderMore = () => setView('menu');
  const handleRequestBill = () => {
    if (deliveryOnly || !tableInfo?.restaurantId || !effectiveTableToken || requestBillLoading || requestBillSent) return;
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
        if (isFreshSessionEntry()) {
          setView('whoDining');
        } else if (loadWhoDiningDone(rid, effectiveTableToken)) {
          setView('menu');
        } else {
          setView('whoDining');
        }
      })
      .catch((err) => {
        const msg = err.response?.data?.error || err.message || 'Invalid or expired code';
        setGroupJoinError(msg);
      })
      .finally(() => setGroupJoinFromOccupiedLoading(false));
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

  const handleMenuChatSend = () => {
    const msg = menuChatInput.trim();
    if (!msg || !tableInfo?.restaurantId || menuChatLoading) return;
    setMenuChatInput('');
    setMenuChatMessages((prev) => [...prev, { role: 'user', content: msg }]);
    setMenuChatLoading(true);
    menuChat(tableInfo.restaurantId, msg, {
      cartItemNames: cart.map((c) => c.name).filter(Boolean),
      cartCategories: getCartCategories(cart, menu),
      dietaryPreference: vegFilter === 'all' ? '' : vegFilter,
    })
      .then((data) => {
        setMenuChatMessages((prev) => [
          ...prev,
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
          {
            role: 'assistant',
            content: "Sorry, I couldn't get a response. Try again or browse the menu.",
            suggestedItemIds: [],
          },
        ]);
      })
      .finally(() => setMenuChatLoading(false));
  };

  const suggestedItems = useMemo(() => {
    const lastAssistant = [...menuChatMessages].reverse().find((m) => m.role === 'assistant' && (m.suggestedItemIds?.length > 0));
    const ids = lastAssistant?.suggestedItemIds || [];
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

  const currentOrderStatusLabel =
    currentOrderStatus === 'received'
      ? 'Received'
      : currentOrderStatus === 'preparing'
        ? 'Preparing'
        : currentOrderStatus === 'ready'
          ? 'Ready'
          : currentOrderStatus === 'served' || currentOrderStatus === 'delivered'
            ? 'Served'
            : currentOrderStatus
              ? String(currentOrderStatus)
              : null;

  const restaurantName = menu?.restaurantName || tableInfo?.restaurantName;
  const dishSummaryMap = (dishSummary.dishSummaries || []).reduce((acc, d) => {
    acc[d.menuItemId] = d;
    return acc;
  }, {});
  const restaurantRating = dishSummary.restaurantRating || { avgStars: 0, reviewCount: 0 };
  const suggestionIds = new Set(
    (customerSuggestions || []).map((s) => s._id?.toString?.() ?? s._id)
  );
  const allItems = menu?.items || [];
  const searchLower = menuSearchQuery.trim().toLowerCase();
  const itemsFilteredBySearch =
    searchLower === ''
      ? allItems
      : allItems.filter(
          (item) =>
            (item.name && item.name.toLowerCase().includes(searchLower)) ||
            (item.description && item.description.toLowerCase().includes(searchLower))
        );
  const itemsFilteredByVeg =
    vegFilter === 'all'
      ? itemsFilteredBySearch
      : vegFilter === 'veg'
        ? itemsFilteredBySearch.filter((item) => item.isVeg !== false)
        : itemsFilteredBySearch.filter((item) => item.isVeg === false);
  const itemsByCategory = itemsFilteredByVeg.reduce((acc, item) => {
    (acc[item.category] = acc[item.category] || []).push(item);
    return acc;
  }, {});
  const categoryKeys = useMemo(
    () => sortMenuCategories(Object.keys(itemsByCategory), {
      ownerOrder: menu?.settings?.categoryOrder,
      priority: menu?.segment === 'cafe' ? getCafeCategoryPriority : undefined,
    }),
    [itemsByCategory, menu?.segment, menu?.settings?.categoryOrder],
  );
  const todaysSpecials = itemsFilteredByVeg.filter((item) => item.isTodaysSpecial);
  const chefSpecials = itemsFilteredByVeg.filter((item) => item.isChefSpecial);
  const recommendedFilteredBySearch =
    activeCategory === RECOMMENDED_CATEGORY && searchLower
      ? customerSuggestions.filter(
          (s) =>
            (s.name && s.name.toLowerCase().includes(searchLower)) ||
            (s.description && s.description.toLowerCase().includes(searchLower))
        )
      : customerSuggestions;
  const quickAddItems =
    customerSuggestions.length > 0
      ? customerSuggestions
      : (() => {
          const byCat = allItems.reduce((acc, item) => {
            (acc[item.category] = acc[item.category] || []).push(item);
            return acc;
          }, {});
          const breads = (byCat['Breads'] || byCat['breads'] || []).slice(0, 5);
          const beverages = (byCat['Beverages'] || byCat['beverages'] || []).slice(0, 5);
          return [...breads, ...beverages].slice(0, 10);
        })();

  const canPlaceOrder = !isGroupOrder || isGroupStarter;

  // --- Render by view ---
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        <p className="text-gray-500">Loading menu…</p>
      </div>
    );
  }

  if (tableOccupied) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-6 text-center">
        <h1 className="text-xl font-semibold text-gray-900">This table is occupied.</h1>
        <p className="mt-3 text-gray-600">
          If you&apos;re joining a group order, use the link shared by your friend.
        </p>
        <p className="mt-2 text-sm text-gray-600">Or enter the group code below to join.</p>
        {tableInfo?.restaurantId && (
          <div className="mt-4 flex w-full max-w-xs flex-wrap items-center justify-center gap-2">
            <input
              type="text"
              placeholder="Enter group code"
              value={groupJoinCodeInput}
              onChange={(e) => {
                setGroupJoinCodeInput(e.target.value.toUpperCase());
                setGroupJoinError('');
              }}
              className="max-w-[8rem] rounded-lg border border-gray-300 px-3 py-2 text-sm uppercase shadow-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              disabled={groupJoinFromOccupiedLoading}
            />
            <button
              type="button"
              onClick={handleJoinByCodeFromOccupied}
              disabled={groupJoinFromOccupiedLoading || !(groupJoinCodeInput || '').trim()}
              className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50"
            >
              {groupJoinFromOccupiedLoading ? 'Joining…' : 'Join'}
            </button>
          </div>
        )}
        {groupJoinError && (
          <p className="mt-2 text-sm text-red-600">{groupJoinError}</p>
        )}
        <div className="mt-4 flex justify-center">
          <GroupCodeInstructionCollapsible />
        </div>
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
        onStartNew={() => {
          // Escape hatch: forget this phone's session and ask for a fresh one.
          const rid = tableInfo?.restaurantId?._id ?? tableInfo?.restaurantId;
          clearTableSessionId(rid, effectiveTableToken);
          clearOwnerToken(rid, effectiveTableToken);
          setView('menu');
          setLoading(true);
          setStartAttempt((a) => a + 1);
        }}
      />
    );
  }

  if (view === 'bill') {
    const session = loadSession(tableInfo.restaurantId, effectiveTableToken);
    let billGstBreakdown = null;
    const gstRate = menu?.gstRatePercent;
    if (session.orders?.length && gstRate > 0) {
      const taxableValue = session.orders.reduce((s, o) => s + (Number(o.subtotal) ?? Number(o.total) ?? 0), 0);
      if (taxableValue > 0) {
        const halfRate = gstRate / 2;
        const cgstAmount = (taxableValue * halfRate) / 100;
        const sgstAmount = (taxableValue * halfRate) / 100;
        billGstBreakdown = {
          taxableValue,
          cgstPercent: halfRate,
          sgstPercent: halfRate,
          cgstAmount,
          sgstAmount,
          totalTax: cgstAmount + sgstAmount,
          grandTotal: taxableValue + cgstAmount + sgstAmount,
        };
      }
    }
    return (
      <BillView
        session={{
          orders: session.orders,
          restaurantName: tableInfo.restaurantName,
          tableNumber: tableInfo.tableNumber,
        }}
        gstBreakdown={billGstBreakdown}
        onOrderMore={handleBillOrderMore}
        onRequestBill={handleRequestBill}
        requestBillLoading={requestBillLoading}
        requestBillSent={requestBillSent}
        billRequestedAt={billRequestedAtFromServer}
        requestedAt={requestedAtFromResponse ?? billRequestedAtFromServer}
      />
    );
  }

  if (orderResult) {
    const served = orderStatus === 'served' || orderStatus === 'delivered';
    return (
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
        onOrderAgain={handleOrderAgain}
        onViewBill={handleViewBill}
        sessionOrderCount={sessionOrders.length}
        quickAddItems={quickAddItems}
        onQuickAdd={(item) => addToCart(item, 1)}
      />
    );
  }

  const handleAskMoreFromSuggestions = (moodText) => {
    const firstMessage = moodText
      ? `I'm in the mood for ${moodText}, suggest something else?`
      : 'Can you suggest something else?';
    setMenuChatOpen(true);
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

  if (view === 'returning' && returningBrain) {
    const sessionBasePath = deliveryOnly ? `/r/${restaurantId}/delivery` : `/r/${restaurantId}/t/${tableToken}`;
    return (
      <ReturningCustomerView
        greeting={returningBrain.greeting || returningBrain.welcome_message}
        subtext={returningBrain.subtext}
        lastOrderItems={returningBrain.last_order_items}
        preferredMood={returningBrain.preferred_mood}
        restaurantName={restaurantName}
        showMoodShortcut={menu?.moodEnabled === true && !!(returningBrain.preferred_mood || '').trim()}
        onReorderLast={() => {
          for (const row of returningBrain.last_order_items || []) {
            const id = row.id ?? row.menuItemId;
            const full = menu?.items?.find((m) => String(m._id) === String(id));
            if (!full || full.isAvailable === false) continue;
            const qty = Number(row.qty ?? row.quantity ?? 1) || 1;
            addToCart(full, qty, undefined, undefined, undefined, 'reorder');
          }
          setReturningBrain(null);
          setView('menu');
          navigate(sessionBasePath ? `${sessionBasePath}/cart` : 'cart');
        }}
        onContinueMenu={() => {
          setReturningBrain(null);
          setView('menu');
        }}
        onContinueWithMood={() => {
          const mood = (returningBrain.preferred_mood || '').trim();
          if (mood) {
            setMoodSelected(mood);
            setMoodDisplayText(mood);
          }
          setReturningBrain(null);
          setView('mood');
        }}
      />
    );
  }

  if (view === 'whoDining') {
    const sessionBasePath = deliveryOnly ? `/r/${restaurantId}/delivery` : `/r/${restaurantId}/t/${tableToken}`;
    return (
      <CinematicWhoDiningView
        restaurantName={restaurantName}
        restaurantId={tableInfo?.restaurantId}
        customerName={customerName}
        customerPhone={customerPhone}
        setCustomerName={setCustomerName}
        setCustomerPhone={setCustomerPhone}
        mandatory={customerCaptureMandatory}
        onContinue={handleWhoDiningContinue}
        onSkip={handleWhoDiningSkip}
        onOrderUsual={(items) => {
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
          navigate(sessionBasePath ? `${sessionBasePath}/cart` : 'cart');
        }}
        sessionBasePath={sessionBasePath}
        loading={whoDiningLoading}
        error={error}
      />
    );
  }

  if (view === 'mood') {
    return (
      <CinematicMoodView
        restaurantName={restaurantName}
        initialCustomMood={moodDisplayText}
        onSelectMood={(value) => {
          setMoodSelected(value);
          setMoodDisplayText(MOOD_OPTIONS.find((o) => o.value === value)?.label ?? value);
          setSuggestionsLoading(true);
          getMoodSuggestions(tableInfo.restaurantId, { mood: value })
            .then((data) => {
              setMoodSuggestions(data.suggestions || []);
              setView('suggestions');
            })
            .catch(() => setError('Could not load suggestions'))
            .finally(() => setSuggestionsLoading(false));
        }}
        onCustomMood={(text) => {
          setMoodDisplayText(text);
          setSuggestionsLoading(true);
          getMoodSuggestions(tableInfo.restaurantId, { customMood: text })
            .then((data) => {
              setMoodSuggestions(data.suggestions || []);
              setView('suggestions');
            })
            .catch(() => setError('Could not load suggestions'))
            .finally(() => setSuggestionsLoading(false));
        }}
        onSkip={() => setView('menu')}
        suggestionsLoading={suggestionsLoading}
      />
    );
  }

  if (view === 'suggestions') {
    return (
      <CinematicSuggestionsView
        restaurantName={restaurantName}
        suggestions={moodSuggestions}
        onAddToCart={addToCart}
        onSeeFullMenu={() => setView('menu')}
        onAskMore={handleAskMoreFromSuggestions}
        moodDisplayText={moodDisplayText}
        error={error}
      />
    );
  }

  // --- Main menu view ---
  const handleVariantSelect = (itemId, variant) => {
    setSelectedVariantByItem((p) => ({ ...p, [itemId]: variant }));
  };

  return (
    <div className="min-h-screen bg-gray-50 pb-28">
      <ReviewModal dish={reviewModalDish} onClose={() => setReviewModalDish(null)} />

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
        showVariantSelector={showVariantSelector}
        isSuggested={
          selectedItemDetail &&
          suggestionIds.has(selectedItemDetail._id?.toString?.() ?? selectedItemDetail._id)
        }
        onQuantityChange={setDetailSheetQty}
        onInstructionChange={(id, value) => setCartInstruction(id, value)}
        onVariantSelect={handleVariantSelect}
        onAddToCart={(item, qty, explicitPrice, variantKey, variantLabel) => {
          addToCart(item, qty, explicitPrice, variantKey, variantLabel);
          setSelectedItemDetail(null);
        }}
        onClose={() => setSelectedItemDetail(null)}
        restaurantId={tableInfo?.restaurantId || restaurantId}
        upsellConfig={menu?.upsell ?? null}
      />

      <MenuHeader
        restaurantName={restaurantName}
        tableNumber={tableInfo?.tableNumber}
        welcomeBackName={welcomeBackName}
        restaurantRating={restaurantRating}
        menuSearchQuery={menuSearchQuery}
        onSearchChange={setMenuSearchQuery}
        currentOrderFromStorage={currentOrderFromStorage}
        currentOrderStatusLabel={currentOrderStatusLabel}
        onViewOrderStatus={handleViewOrderStatus}
        sessionOrdersLength={sessionOrders.length}
        onViewBill={handleViewBill}
        onRequestBill={handleRequestBill}
        requestBillLoading={requestBillLoading}
        requestBillSent={requestBillSent}
        deliveryOnly={deliveryOnly}
      />

      {menu?.banners?.length > 0 && (
        <section className="mx-auto max-w-2xl px-4 pt-2 sm:px-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">Current offers</h2>
          <BannerCarousel banners={menu.banners} />
        </section>
      )}

      {todaysSpecials.length > 0 && (
        <section className="mx-auto max-w-2xl px-4 py-4 sm:px-6">
          <h2 className="mb-4 text-lg font-bold text-gray-900 sm:text-xl">Today&apos;s special</h2>
          <div className="space-y-4">
            {todaysSpecials.map((item) => {
              const itemId = item._id?.toString?.() ?? item._id;
              const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (tablePriceZone === 'ac' ? 'ac' : tablePriceZone === 'non_ac' ? 'non_ac' : null);
              const qty =
                cart.find(
                  (c) =>
                    (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                    (c.variantKey ?? null) === (variantKeyForItem ?? null)
                )?.quantity || 0;
              return (
                <MenuItemCard
                  key={item._id}
                  item={item}
                  effectivePrice={getEffectivePrice(item)}
                  cartQty={qty}
                  instructions={instructions[item._id] || ''}
                  showVariantSelector={showVariantSelector}
                  selectedVariant={selectedVariantByItem[itemId]}
                  dishSummary={dishSummaryMap[itemId]}
                  isSuggested={suggestionIds.has(itemId)}
                  tablePriceZone={tablePriceZone}
                  onAddToCart={addToCart}
                  onSetInstruction={(id, value) => setCartInstruction(id, value)}
                  onVariantSelect={handleVariantSelect}
                  onSeeReviews={(item, summary) => setReviewModalDish({ item, summary })}
                  onViewDetail={(item) => {
                    setSelectedItemDetail(item);
                    setDetailSheetQty(1);
                  }}
                />
              );
            })}
          </div>
        </section>
      )}

      {chefSpecials.length > 0 && (
        <section className="mx-auto max-w-2xl px-4 py-4 sm:px-6">
          <h2 className="mb-4 text-lg font-bold text-gray-900 sm:text-xl">Chef&apos;s special</h2>
          <div className="space-y-4">
            {chefSpecials.map((item) => {
              const itemId = item._id?.toString?.() ?? item._id;
              const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (tablePriceZone === 'ac' ? 'ac' : tablePriceZone === 'non_ac' ? 'non_ac' : null);
              const qty =
                cart.find(
                  (c) =>
                    (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                    (c.variantKey ?? null) === (variantKeyForItem ?? null)
                )?.quantity || 0;
              return (
                <MenuItemCard
                  key={item._id}
                  item={item}
                  effectivePrice={getEffectivePrice(item)}
                  cartQty={qty}
                  instructions={instructions[item._id] || ''}
                  showVariantSelector={showVariantSelector}
                  selectedVariant={selectedVariantByItem[itemId]}
                  dishSummary={dishSummaryMap[itemId]}
                  isSuggested={suggestionIds.has(itemId)}
                  tablePriceZone={tablePriceZone}
                  onAddToCart={addToCart}
                  onSetInstruction={(id, value) => setCartInstruction(id, value)}
                  onVariantSelect={handleVariantSelect}
                  onSeeReviews={(item, summary) => setReviewModalDish({ item, summary })}
                  onViewDetail={(item) => {
                    setSelectedItemDetail(item);
                    setDetailSheetQty(1);
                  }}
                />
              );
            })}
          </div>
        </section>
      )}

      <VegFilter value={vegFilter} onChange={setVegFilter} />

      {isGroupOrder && (
        <GroupOrderBanner
          isGroupStarter={isGroupStarter}
          joinCode={joinCode}
          onCopyLink={copyJoinLink}
          onLeaveGroup={handleLeaveGroup}
          canLeave={!isGroupStarter || groupMemberCount <= 1}
        />
      )}

      {view === 'menu' && !isGroupOrder && tableInfo?.restaurantId && !deliveryOnly && (
        <GroupOrderJoin
          onStartGroup={handleStartGroup}
          groupStarting={groupStarting}
          groupJoinCodeInput={groupJoinCodeInput}
          onJoinCodeChange={setGroupJoinCodeInput}
          onJoinByCode={handleJoinByCode}
          groupJoinError={groupJoinError}
          onClearJoinError={() => setGroupJoinError('')}
        />
      )}

      {orderType === 'delivery' && minOrderValue > 0 && (
        <div className="border-b border-gray-200 bg-gray-50 px-4 py-1.5">
          <p className="text-xs text-gray-600">Free delivery above ₹{minOrderValue}</p>
        </div>
      )}

      <RecommendedStrip
        title="Recommended for you"
        subtitle="Based on your orders"
        items={customerSuggestions}
        onAddToCart={addToCart}
      />

      {(categoryKeys.length > 0 || customerSuggestions.length > 0) && (
        <MenuCategoryTabs
          categoryKeys={categoryKeys}
          activeCategory={activeCategory}
          onCategoryChange={setActiveCategory}
          hasRecommendations={customerSuggestions.length > 0}
        />
      )}

      <main className="mx-auto max-w-2xl p-4 pb-6">
        {error && !(tableInfo && error === 'Failed to load') && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {activeCategory === RECOMMENDED_CATEGORY && (
          <section className="mb-8">
            <h2 className="mb-4 text-lg font-semibold text-gray-900">Recommended for you</h2>
            <div className="space-y-4">
              {recommendedFilteredBySearch.length === 0 ? (
                <p className="text-sm text-gray-500">No matching recommendations.</p>
              ) : (
                recommendedFilteredBySearch.map((item) => {
                  const itemId = item._id?.toString?.() ?? item._id;
                  const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (tablePriceZone === 'ac' ? 'ac' : tablePriceZone === 'non_ac' ? 'non_ac' : null);
                  const qty =
                    cart.find(
                      (c) =>
                        (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                        (c.variantKey ?? null) === (variantKeyForItem ?? null)
                    )?.quantity || 0;
                  return (
                    <MenuItemCard
                      key={item._id}
                      item={item}
                      effectivePrice={item.price}
                      cartQty={qty}
                      instructions={instructions[item._id] || ''}
                      showVariantSelector={false}
                      selectedVariant={null}
                      dishSummary={dishSummaryMap[itemId]}
                      isSuggested={suggestionIds.has(itemId)}
                      tablePriceZone={tablePriceZone}
                      onAddToCart={addToCart}
                      onSetInstruction={(id, value) => setCartInstruction(id, value)}
                      onVariantSelect={handleVariantSelect}
                      onSeeReviews={(item, summary) => setReviewModalDish({ item, summary })}
                      onViewDetail={(item) => {
                        setSelectedItemDetail(item);
                        setDetailSheetQty(1);
                      }}
                    />
                  );
                })
              )}
            </div>
          </section>
        )}

        {activeCategory === ALL_CATEGORY &&
          categoryKeys.map((cat) => (
            <section key={cat} className="mb-8">
              <h2 className="mb-4 text-lg font-semibold text-gray-900">{cat}</h2>
              <div className="space-y-4">
                {itemsByCategory[cat].map((item) => {
                  const itemId = item._id?.toString?.() ?? item._id;
                  const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (tablePriceZone === 'ac' ? 'ac' : tablePriceZone === 'non_ac' ? 'non_ac' : null);
                  const qty =
                    cart.find(
                      (c) =>
                        (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                        (c.variantKey ?? null) === (variantKeyForItem ?? null)
                    )?.quantity || 0;
                  return (
                    <MenuItemCard
                      key={item._id}
                      item={item}
                      effectivePrice={getEffectivePrice(item)}
                      cartQty={qty}
                      instructions={instructions[item._id] || ''}
                      showVariantSelector={showVariantSelector}
                      selectedVariant={selectedVariantByItem[itemId]}
                      dishSummary={dishSummaryMap[itemId]}
                      isSuggested={suggestionIds.has(itemId)}
                      tablePriceZone={tablePriceZone}
                      onAddToCart={addToCart}
                      onSetInstruction={(id, value) => setCartInstruction(id, value)}
                      onVariantSelect={handleVariantSelect}
                      onSeeReviews={(item, summary) => setReviewModalDish({ item, summary })}
                      onViewDetail={(item) => {
                        setSelectedItemDetail(item);
                        setDetailSheetQty(1);
                      }}
                    />
                  );
                })}
              </div>
            </section>
          ))}

        {activeCategory &&
          activeCategory !== RECOMMENDED_CATEGORY &&
          activeCategory !== ALL_CATEGORY &&
          itemsByCategory[activeCategory] && (
            <section className="mb-8">
              <h2 className="mb-4 text-lg font-semibold text-gray-900">{activeCategory}</h2>
              <div className="space-y-4">
                {itemsByCategory[activeCategory].map((item) => {
                  const itemId = item._id?.toString?.() ?? item._id;
                  const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (tablePriceZone === 'ac' ? 'ac' : tablePriceZone === 'non_ac' ? 'non_ac' : null);
                  const qty =
                    cart.find(
                      (c) =>
                        (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                        (c.variantKey ?? null) === (variantKeyForItem ?? null)
                    )?.quantity || 0;
                  return (
                    <MenuItemCard
                      key={item._id}
                      item={item}
                      effectivePrice={getEffectivePrice(item)}
                      cartQty={qty}
                      instructions={instructions[item._id] || ''}
                      showVariantSelector={showVariantSelector}
                      selectedVariant={selectedVariantByItem[itemId]}
                      dishSummary={dishSummaryMap[itemId]}
                      isSuggested={suggestionIds.has(itemId)}
                      tablePriceZone={tablePriceZone}
                      onAddToCart={addToCart}
                      onSetInstruction={(id, value) => setCartInstruction(id, value)}
                      onVariantSelect={handleVariantSelect}
                      onSeeReviews={(item, summary) => setReviewModalDish({ item, summary })}
                      onViewDetail={(item) => {
                        setSelectedItemDetail(item);
                        setDetailSheetQty(1);
                      }}
                    />
                  );
                })}
              </div>
            </section>
          )}
      </main>

      {menu?.moodEnabled && (
        <div className="mx-auto max-w-2xl px-4 pb-2">
          <p className="mb-2 text-sm font-medium text-gray-700">How are you today?</p>
          <div className="flex flex-wrap gap-2">
            {MOOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMoodSelected(moodSelected === opt.value ? '' : opt.value)}
                className={`rounded-full px-3 py-1.5 text-sm ${
                  moodSelected === opt.value
                    ? 'bg-primary-600 text-white'
                    : 'border border-gray-300 bg-white text-gray-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <DeliverySection
        orderType={orderType}
        onOrderTypeChange={setOrderType}
        deliveryEnabled={menu?.deliveryEnabled}
        deliveryAddress={deliveryAddress}
        deliveryLandmark={deliveryLandmark}
        onDeliveryAddressChange={setDeliveryAddress}
        onDeliveryLandmarkChange={setDeliveryLandmark}
        minOrderValue={minOrderValue}
        deliveryOnly={deliveryOnly}
      />

      {tableInfo?.restaurantId && menu && (
        <>
          <button
            type="button"
            onClick={() => setMenuChatOpen((o) => !o)}
            className="fixed bottom-24 right-4 z-30 flex h-14 w-12 items-center justify-center safe-area-inset-bottom [filter:drop-shadow(0_2px_8px_rgba(0,0,0,0.12))] hover:[filter:drop-shadow(0_4px_12px_rgba(0,0,0,0.18))]"
            aria-label="Ask the menu"
            title="Ask the menu"
          >
            <BombIcon className="h-14 w-12" animated />
          </button>
          <MenuChatDrawer
            open={menuChatOpen}
            onClose={() => setMenuChatOpen(false)}
            messages={menuChatMessages}
            inputValue={menuChatInput}
            onInputChange={setMenuChatInput}
            onSend={handleMenuChatSend}
            loading={menuChatLoading}
            suggestedItems={suggestedItems}
            onSuggestedItemClick={handleSuggestedItemClick}
            onQuickAdd={handleMenuChatQuickAdd}
          />
        </>
      )}

      <CartFooter
        subtotal={subtotal}
        total={total}
        orderType={orderType}
        deliveryCharge={deliveryCharge}
        customerName={customerName}
        customerPhone={customerPhone}
        onCustomerNameChange={setCustomerName}
        onCustomerPhoneChange={setCustomerPhone}
        onPlaceOrder={handlePlaceOrder}
        placing={placing}
        disabled={cart.length === 0 || !canPlaceDelivery}
        canPlaceOrder={canPlaceOrder}
      />
    </div>
  );
}
