import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useSocket } from '../../hooks/useSocket.js';
import usePullToRefresh from '../../hooks/usePullToRefresh.js';
import PullIndicator from '../../components/ui/PullIndicator.jsx';
import { channelFor, splitByChannel, hiddenHint, blockedNames, blockedMessage } from '../../utils/serviceTypes.js';
import { isChannelItem, channelVariant, channelPrice } from '../../utils/channelPrice.js';
import { useIsNarrow } from '../../hooks/useIsNarrow.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Card from '../../components/ui/Card.jsx';
import { orderCategories } from '../../utils/categoryOrder.js';
import { hasPlanFeature } from '../../config/plans.js';
import { getLabels } from '../../utils/labels.js';
import { isValidPhone, isValidCustomerName } from '../../utils/phone.js';
import { getDeviceId } from '../../services/offlineDevice.js';
import useCartHandoff from '../../hooks/useCartHandoff.js';
import { CART_SURFACES } from '../../services/cartHandoff.js';
import TreeFlowBuilder from './TreeFlowBuilder.jsx';
import ItemPickerSheet from './spotmap/ItemPickerSheet.jsx';
import SettleSheet from './spotmap/SettleSheet.jsx';
import B2BInvoiceFields from '../../components/billing/B2BInvoiceFields.jsx';
import { gstOnBase } from '../../utils/orderBill.js';
import { rupees2 } from '../../utils/money.js';
import useSlingPosVoice from './voice/useSlingPosVoice.js';
import { resolveWakeConfig } from './voice/wakeConfig.js';
import { wakeEngineFor } from './voice/wakeWord.js';
import { resolveAddAction, isAffirmative, isNegative, suggestionToAccept, CONFIRM_PUNCH } from './voice/posVoiceLogic.js';
import { ASK_ELSEWHERE } from './voice/askElsewhere.js';
import { voiceAgentOn } from './voice/voiceGate.js';
import { serverDraftOn, postTurn } from './voice/serverDraft.js';
import { playEarcon } from './voice/earcon.js';
import { useSlingCoachStore } from '../../store/slingCoachStore.js';
import { speakText } from '../../services/slingSpeaker.js';
import { parseDeliveryFee } from '../../utils/deliveryFee.js';

const INCOMING_ACTIVE = new Set(['received', 'preparing', 'ready', 'pending_approval', 'payment_pending']);

/**
 * Cart identity for a line built by the item picker.
 *
 * The chosen options are PART of the identity: two cups differing only by
 * flavour are different products, and merging them would punch one flavour
 * twice while dropping the other — the kitchen makes the wrong thing and stock
 * comes off the wrong packet. Options are sorted so the same pair picked in a
 * different order still merges.
 */
export function pickedLineKey(line) {
  const modSig = (line?.selectedModifiers || [])
    .map((m) => `${m.modifierGroupId}:${m.optionId}`)
    .sort()
    .join('|');
  return `${line?.menuItemId}_${line?.variantKey || ''}_${modSig}`;
}

/** Active customer-initiated self-order-QR orders, newest first. Staff punches (intake:'pos') are excluded. */
export function incomingSelfOrders(orders = []) {
  return orders
    .filter((o) => o.intake === 'self_qr' && INCOMING_ACTIVE.has(o.status))
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0));
}

/**
 * Fold ONE socket-delivered order into the incoming strip.
 *
 * The strip used to re-fetch all 50 counter orders on every `order:new` and
 * `order:updated` — so during service each punch cost every open POS another
 * ~11 KB round trip, which is what made the page feel slow on mobile data. The
 * socket already carries the whole order, so apply it in place instead.
 *
 * An order that no longer belongs (settled, served, cancelled, or a staff punch)
 * is dropped rather than left behind.
 */
export function mergeIncomingOrder(list = [], order) {
  if (!order?._id) return list;
  const rest = list.filter((o) => String(o._id) !== String(order._id));
  const belongs = order.intake === 'self_qr' && INCOMING_ACTIVE.has(order.status);
  return incomingSelfOrders(belongs ? [...rest, order] : rest);
}

/** Fast POS "Send Bill" (settings.fastPos.billOnRequest): statuses a counter/
 *  takeaway order can sit in while still awaiting its bill or its payment. Wider
 *  than INCOMING_ACTIVE on purpose — 'served' belongs here (the whole point is a
 *  diner who has finished eating and is now asking for the bill), but that status
 *  is deliberately excluded from the self-order Incoming strip above. */
const BILLS_ACTIVE = new Set(['received', 'preparing', 'ready', 'served']);

/**
 * Unpaid, staff-punched (not self_qr — that's the Incoming strip's job) counter/
 * delivery orders: the queue a cashier works the "Send Bill" / "Settle" flow off
 * of. Bills already sent (billRequestedAt set) sort first — that's the part of
 * the queue actually waiting on the cashier right now.
 */
export function billsAwaitingOrders(orders = []) {
  return orders
    .filter((o) => o.intake !== 'self_qr' && BILLS_ACTIVE.has(o.status) && o.payment?.status !== 'paid')
    .sort((a, b) => {
      const ar = a.billRequestedAt ? 1 : 0;
      const br = b.billRequestedAt ? 1 : 0;
      if (ar !== br) return br - ar;
      return (b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0);
    });
}

/** Fold ONE socket-delivered order into the bills list — same in-place-apply
 *  reasoning as mergeIncomingOrder above (see its comment). */
export function mergeBillsOrder(list = [], order) {
  if (!order?._id) return list;
  const rest = list.filter((o) => String(o._id) !== String(order._id));
  const belongs = order.intake !== 'self_qr' && BILLS_ACTIVE.has(order.status) && order.payment?.status !== 'paid';
  return billsAwaitingOrders(belongs ? [...rest, order] : rest);
}

export default function QsrPosPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const socket = useSocket();

  const [restaurant, setRestaurant] = useState(null);
  const [incomingOrders, setIncomingOrders] = useState([]);
  const [settlingId, setSettlingId] = useState(null);
  // Fast POS "Send Bill" (settings.fastPos.billOnRequest) — see billsAwaitingOrders.
  const [billsOrders, setBillsOrders] = useState([]);
  const [sendingBillId, setSendingBillId] = useState(null);
  const [billsSettleOrder, setBillsSettleOrder] = useState(null);
  const [gateLoading, setGateLoading] = useState(true);
  const [menuItems, setMenuItems] = useState([]);
  const [frequentItems, setFrequentItems] = useState([]);
  const [activeCategory, setActiveCategory] = useState('All');
  const [cart, setCart] = useState([]);
  const cartRef = useRef(cart);

useEffect(() => {
  cartRef.current = cart;
}, [cart]);
  const [isTakeaway, setIsTakeaway] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [placing, setPlacing] = useState(false);
  const [tokenFlash, setTokenFlash] = useState(null);
  const [variantModal, setVariantModal] = useState(null);
  const [showFrequent, setShowFrequent] = useState(true);
  const [activeTab, setActiveTab] = useState('pos');
  const [tables, setTables] = useState([]);
  const [selectedTableId, setSelectedTableId] = useState('');
  const [orderMode, setOrderMode] = useState('spot');
  const [flashTableLabel, setFlashTableLabel] = useState('');
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [pickerItem, setPickerItem] = useState(null);
  const [billing, setBilling] = useState({ gstin: null, legalName: null, isB2B: false, valid: true });
  const [query, setQuery] = useState('');

  const isCafe = restaurant?.segment === 'cafe';
  console.log('[Fast POS table debug]', {
  segment: restaurant?.segment,
  isCafe,
  tablesLoaded: tables.length,
  tableNumbers: tables.map((t) => t.tableNumber),
});
  const labels = getLabels(restaurant?.segment);
  const captureCustomer = restaurant?.settings?.fastPos?.captureCustomer ?? true;
  const showImages = restaurant?.settings?.fastPos?.showImages ?? false;
  const billOnRequest = restaurant?.settings?.fastPos?.billOnRequest === true;
  const deliveryAvailable = (restaurant?.settings?.deliveryEnabled === true || restaurant?.segment === 'cloud_kitchen') && hasPlanFeature(restaurant, 'delivery');
  const [delivery, setDelivery] = useState({ address: '', landmark: '', pinCode: '', phone: '' });
  const [deliveryFee, setDeliveryFee] = useState('');
  const [deliveryEta, setDeliveryEta] = useState(null);
  const [deliveryNote, setDeliveryNote] = useState('');
  const [checkingDelivery, setCheckingDelivery] = useState(false);

  /**
   * The cart travels to the hub when the network drops mid-order, and comes back
   * out of the URL fragment on arrival. The switch is automatic and has no
   * countdown (spec §3), so without this a till with a queue in front of it loses
   * the order it was halfway through typing. The customer row rides along because
   * it was typed on the same screen and is just as lost otherwise.
   */
  useCartHandoff(
    CART_SURFACES.qsrPos,
    { items: cart, isTakeaway, customerName, customerPhone },
    useCallback((handed) => {
      setCart(handed.items || []);
      setIsTakeaway(!!handed.isTakeaway);
      setCustomerName(handed.customerName || '');
      setCustomerPhone(handed.customerPhone || '');
    }, []),
  );

  useEffect(() => {
    if (!restaurantId) return;
    setGateLoading(true);
    axios
      .get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => setRestaurant(null))
      .finally(() => setGateLoading(false));
  }, [restaurantId]);

  // Fires on restaurantId, NOT on the loaded restaurant: these used to wait for
  // /restaurants/me, which put the two biggest payloads (the 41 KB menu) a full
  // round trip behind the plan gate — 300-800ms of dead time on mobile data before
  // the menu even started downloading. The gate only decides what renders, so the
  // fetches can run alongside it. A store that then fails the gate has wasted one
  // request and shows the upgrade screen, same as before.
  useEffect(() => {
    if (!restaurantId) return;
    // /menu/order-items (requireOrdersTableMap) — supervisor-accessible, unlike the
    // owner-only /menu/items. Fast POS must load for supervisors too.
    axios.get(`/restaurants/${restaurantId}/menu/order-items`).then(({ data }) => {
      setMenuItems(Array.isArray(data) ? data : data.items || []);
    }).catch(() => {});
    axios.get('/restaurants/me/frequent-items').then(({ data }) => {
      setFrequentItems(data || []);
    }).catch(() => {});
  }, [restaurantId]);

  // Returns the promise — refreshPos below races these against the pull gesture's
  // 10s cap, and an undefined return settled the arrow on the 400ms floor while the
  // till was still waiting.
  const fetchTables = useCallback(() => {
  if (!restaurantId) return Promise.resolve();
    return axios
      .get(`/restaurants/${restaurantId}/tables/for-order`)
      .then(({ data }) => setTables(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [restaurantId]);

  useEffect(() => { fetchTables(); }, [fetchTables]);

  // Incoming self-order-QR orders (customer phones) — a strip staff can settle
  // without leaving Fast POS. Fetch active counter orders + refresh on socket.
  const fetchIncoming = useCallback(() => {
    if (!restaurantId) return Promise.resolve();
    return axios
      .get(`/restaurants/${restaurantId}/orders`, { params: { scope: 'counter', status: 'received,preparing,ready', limit: 50 } })
      .then(({ data }) => setIncomingOrders(incomingSelfOrders(data?.orders || [])))
      .catch(() => {});
  }, [restaurantId]);

  useEffect(() => { fetchIncoming(); }, [fetchIncoming]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    const apply = (order) => setIncomingOrders((list) => mergeIncomingOrder(list, order));
    // Re-sync on (re)connect only. Applying events in place means a dropped event
    // would otherwise leave the strip stale — and a POS on mobile data drops them.
    socket.on('order:new', apply);
    socket.on('order:updated', apply);
    socket.on('connect', fetchIncoming);
    return () => {
      socket.off('order:new', apply);
      socket.off('order:updated', apply);
      socket.off('connect', fetchIncoming);
    };
  }, [socket, restaurantId, fetchIncoming]);

  // Fast POS "Send Bill" (settings.fastPos.billOnRequest) — off for everyone until
  // an outlet's owner turns it on. No-ops entirely when off, so this changes
  // nothing for a store that never asked for it. Wider status net than
  // fetchIncoming above: 'served' belongs here (the whole point is a diner who has
  // finished eating and is now asking for the bill).
  const fetchBills = useCallback(() => {
    if (!restaurantId || !billOnRequest) return Promise.resolve();
    return axios
      .get(`/restaurants/${restaurantId}/orders`, { params: { scope: 'counter', status: 'received,preparing,ready,served', limit: 50 } })
      .then(({ data }) => setBillsOrders(billsAwaitingOrders(data?.orders || [])))
      .catch(() => {});
  }, [restaurantId, billOnRequest]);

  useEffect(() => { fetchBills(); }, [fetchBills]);

  useEffect(() => {
    if (!socket || !restaurantId || !billOnRequest) return;
    const apply = (order) => setBillsOrders((list) => mergeBillsOrder(list, order));
    socket.on('order:new', apply);
    socket.on('order:updated', apply);
    socket.on('connect', fetchBills);
    return () => {
      socket.off('order:new', apply);
      socket.off('order:updated', apply);
      socket.off('connect', fetchBills);
    };
  }, [socket, restaurantId, billOnRequest, fetchBills]);

  // Pull-to-refresh: /qsr-pos routes under OwnerLayout, whose AppLayout puts the page
  // inside `<main class="flex-1 overflow-auto">` — the document itself never scrolls,
  // the item grid does. So the gesture must scope to that container, not the page.
  //
  // allSettled, not all: both fetchers return real promises, so `all` would
  // short-circuit on the first rejection and settle the indicator while the other
  // request was still running. customer-pwa made the same call for the same reason.
  const posScrollRef = useRef(null);
  const refreshPos = useCallback(
    () => Promise.allSettled([fetchTables(), fetchIncoming(), fetchBills()]),
    [fetchTables, fetchIncoming, fetchBills],
  );
  const pull = usePullToRefresh(refreshPos, { scrollRef: posScrollRef });

  const settleIncoming = useCallback((orderId) => {
    if (!restaurantId || settlingId) return;
    setSettlingId(orderId);
    axios
      .post(`/restaurants/${restaurantId}/orders/${orderId}/settle`, { paymentMethod: 'cash' })
      .then(() => fetchIncoming())
      .catch(() => {})
      .finally(() => setSettlingId(null));
  }, [restaurantId, settlingId, fetchIncoming]);

  // Send Bill: prints the bill and stamps billRequestedAt — does NOT settle.
  // Re-tappable on purpose (the cashier taps it again if the paper ran out).
  const sendBill = useCallback((orderId) => {
    if (!restaurantId || sendingBillId) return;
    setSendingBillId(orderId);
    axios
      .post(`/restaurants/${restaurantId}/orders/${orderId}/request-bill`, {})
      .then(() => fetchBills())
      .catch((err) => alert(err?.response?.data?.error || 'Could not send the bill'))
      .finally(() => setSendingBillId(null));
  }, [restaurantId, sendingBillId, fetchBills]);

  // Settle a bill from the "Bills" strip — same endpoint + payload shape
  // OrdersPage's own SettleSheet integration uses (settleOrder there).
  const settleBillsOrder = useCallback((orderId, payment) => {
    if (!restaurantId) return;
    axios
      .post(`/restaurants/${restaurantId}/orders/${orderId}/settle`, payment)
      .then(() => { setBillsSettleOrder(null); fetchBills(); })
      .catch((err) => alert(err?.response?.data?.error || 'Could not settle the bill'));
  }, [restaurantId, fetchBills]);

  const categoryOrder = restaurant?.settings?.categoryOrder;
  const categories = useMemo(() => {
    // Include categories that hold only out-of-stock items — those items stay visible
    // (shown as disabled "Out of stock"), so their category must remain navigable.
    //
    // Only the REAL categories are ordered: 'All' is pinned first and 'Combos' is a
    // synthetic tab pinned last, so neither belongs in the owner's arrangement.
    const cats = orderCategories(menuItems.map((i) => i.category), categoryOrder);
    const hasCombos = menuItems.some((i) => i.isCombo);
    return ['All', ...cats, ...(hasCombos ? ['Combos'] : [])];
  }, [menuItems, categoryOrder]);

  const isNarrow = useIsNarrow();
  const serviceTypesOn = restaurant?.flags?.menuServiceTypes === true;
  const serviceChannel = channelFor({
    isDelivery: orderMode === 'delivery',
    // Cafe drives everything off a three-way orderMode; QSR keeps a separate
    // isTakeaway toggle alongside it.
    isTakeaway: isCafe ? orderMode === 'takeaway' : isTakeaway,
  });

  const { filteredItems, hiddenCount } = useMemo(() => {
    // Out-of-stock items stay in the grid (rendered disabled); items the current
    // channel cannot sell are removed outright.
    const base = serviceTypesOn
      ? splitByChannel(menuItems, serviceChannel)
      : { shown: menuItems, hidden: [] };
    const all = base.shown;
    const q = query.trim().toLowerCase();
    let list;
    if (q) list = all.filter((i) => i.name?.toLowerCase().includes(q));
    else if (activeCategory === 'All') list = all;
    else if (activeCategory === 'Combos') list = all.filter((i) => i.isCombo);
    else list = all.filter((i) => i.category === activeCategory);
    return { filteredItems: list, hiddenCount: base.hidden.length };
  }, [menuItems, activeCategory, query, serviceTypesOn, serviceChannel]);

  const menuById = useMemo(
    () => new Map(menuItems.map((m) => [String(m._id), m])),
    [menuItems]
  );

function resolveVoiceAddAction(menuItems, action) {
  const requestedId = String(action?.itemId ?? '');
  const requestedName = String(
    action?.resolvedName ?? action?.name ?? ''
  ).trim().toLowerCase();

  const item = (menuItems || []).find((menuItem) => {
    if (requestedId && String(menuItem._id) === requestedId) {
      return true;
    }

    return (
      requestedName &&
      String(menuItem.name ?? '').trim().toLowerCase() === requestedName
    );
  });

  if (!item) {
    return { kind: 'clarify', candidates: [] };
  }

  const qty = Math.max(
    1,
    Math.min(99, Number(action?.qty) || 1)
  );

  if (item.priceVariants?.length) {
    return { kind: 'variant', item, qty };
  }

  return { kind: 'add', item, qty };
}

  /**
   * Frequent items, swapped for their real menu rows.
   *
   * /frequent-items returns a six-field projection — no serviceTypes, no
   * priceVariants, no modifierGroups. Punching one of these raw objects added it
   * at the base price with no add-on picker and no channel filtering, so a
   * takeaway-only dish stayed on the strip in Dine-in and a channel-priced dish
   * charged the dine-in price whatever the mode.
   */
  const frequentFull = useMemo(
    () => (frequentItems || []).map((f) => menuById.get(String(f._id)) || f),
    [frequentItems, menuById],
  );

  const frequentShown = useMemo(
    () => (serviceTypesOn ? splitByChannel(frequentFull, serviceChannel).shown : frequentFull),
    [frequentFull, serviceTypesOn, serviceChannel],
  );

  /**
   * The PRICING channel — two-valued, delivery folds into takeaway because a
   * delivered dish is packed the same way a collected one is. Distinct from
   * serviceChannel above, which is three-valued and decides sellability.
   */
  const pricingChannel = serviceChannel === 'dine_in' ? 'dinein' : 'takeaway';

  /**
   * Refuses a mode change that would strand a punched line in a channel that
   * cannot sell it. Nothing is removed from the cart — a silent drop changes
   * the bill without the staff member seeing it.
   */
  const trySetChannel = useCallback((next, apply) => {
    if (!serviceTypesOn) { apply(); return; }
    const message = blockedMessage(blockedNames(cart, menuById, next), next);
    if (message) { alert(message); return; }
    apply();
  }, [serviceTypesOn, cart, menuById]);

  /**
   * Flipping Dine-in / Takeaway must re-price lines already punched — that is
   * the whole point of the toggle. Only channel-priced lines move; sizes and
   * add-ons are left alone.
   */
  useEffect(() => {
    setCart((prev) => {
      let changed = false;
      const next = prev.map((line) => {
        const m = menuById.get(String(line.menuItemId));
        if (!m || !isChannelItem(m)) return line;
        const v = channelVariant(m, pricingChannel);
        const price = channelPrice(m, pricingChannel);
        if (!v || (line.price === price && line.variantKey === v.key)) return line;
        changed = true;
        return { ...line, price, variantKey: v.key, variantLabel: v.label };
      });
      return changed ? next : prev;
    });
  }, [pricingChannel, menuById]);

  const addToCart = useCallback((item, variantKey, variantLabel, price) => {
    setCart((prev) => {
      const key = `${item._id}_${variantKey || ''}`;
      const existing = prev.find((c) => c._cartKey === key);
      if (existing) {
        return prev.map((c) => c._cartKey === key ? { ...c, quantity: c.quantity + 1 } : c);
      }
      return [...prev, {
        _cartKey: key,
        menuItemId: item._id,
        name: item.name,
        price: price || item.price,
        quantity: 1,
        variantKey: variantKey || undefined,
        variantLabel: variantLabel || undefined,
      }];
    });
  }, []);

  /**
   * Add a line built by ItemPickerSheet (size + add-ons).
   *
   * The cart key MUST carry the chosen options: two cups differing only by
   * flavour are different products, and merging them would punch one flavour
   * twice and drop the other. Options are sorted so the same pair picked in a
   * different order still merges.
   */
  const addPickedLine = useCallback((line) => {
    const key = pickedLineKey(line);
    setCart((prev) => {
      const existing = prev.find((c) => c._cartKey === key);
      if (existing) {
        return prev.map((c) => (c._cartKey === key ? { ...c, quantity: c.quantity + line.quantity } : c));
      }
      return [...prev, {
        _cartKey: key,
        menuItemId: line.menuItemId,
        name: line.name,
        // Base (variant) price only — modifierTotal is kept apart, exactly as
        // the SpotMap cart does, because the server re-resolves add-on prices.
        price: line.price,
        modifierTotal: line.modifierTotal || 0,
        quantity: line.quantity,
        variantKey: line.variantKey || undefined,
        variantLabel: line.variantLabel || undefined,
        selectedModifiers: line.selectedModifiers?.length ? line.selectedModifiers : undefined,
      }];
    });
  }, []);

  const handleItemClick = useCallback((item) => {
    if (item.isAvailable === false) return; // out of stock — visible but not orderable
    // Add-ons need the full picker (size-scoped flavours, #11). Items with only
    // sizes keep the one-tap modal — that speed is the point of Fast POS.
    if (item.modifierGroups?.length > 0) {
      setPickerItem(item);
    } else if (isChannelItem(item)) {
      // Dine-in/takeaway prices are NOT a size choice. They resolve from the
      // order's own mode — asking staff to pick one on every line is the bug
      // this replaces, and the toggle above would have no effect on price.
      const v = channelVariant(item, pricingChannel);
      addToCart(item, v?.key, v?.label, channelPrice(item, pricingChannel));
    } else if (item.priceVariants?.length > 0) {
      setVariantModal(item);
    } else {
      addToCart(item);
    }
  }, [addToCart, pricingChannel]);

  const updateQty = useCallback((cartKey, delta) => {
    setCart((prev) => prev.map((c) => {
      if (c._cartKey !== cartKey) return c;
      const newQty = c.quantity + delta;
      return newQty > 0 ? { ...c, quantity: newQty } : null;
    }).filter(Boolean));
  }, []);

  const cartTotal = useMemo(() => cart.reduce((s, c) => s + (c.price + (c.modifierTotal || 0)) * c.quantity, 0), [cart]);
  const cartCount = useMemo(() => cart.reduce((s, c) => s + c.quantity, 0), [cart]);
  // The punch now stores a GST-inclusive total, so the counter has to quote one too —
  // a cart that says ₹100 while the bill prints ₹105 is how staff lose trust in the POS.
  // Mirrors the server's nearest-rupee round on the grand total.
  const cartGst = useMemo(
    () => (cartTotal > 0
      ? gstOnBase({ subtotal: cartTotal, gstRatePercent: restaurant?.settings?.gstRatePercent })
      : null),
    [cartTotal, restaurant?.settings?.gstRatePercent],
  );

  const checkDeliveryFee = useCallback(async () => {
    const pin = delivery.pinCode.trim();
    if (!/^\d{6}$/.test(pin)) return;
    setCheckingDelivery(true);
    setDeliveryNote('');
    try {
      const { data } = await axios.post(`/public/restaurants/${restaurantId}/check-delivery`, { pinCode: pin });
      setDeliveryFee(String(data.totalDeliveryFee ?? 0));
      setDeliveryEta(data.estimatedMinutes ?? null);
      if (data.deliverable === false) setDeliveryNote(data.message || 'Outside delivery area — set a manual fee.');
    } catch {
      setDeliveryNote('Could not fetch fee — enter a manual delivery fee.');
    } finally {
      setCheckingDelivery(false);
    }
  }, [delivery.pinCode, restaurantId]);

  const placeOrder = useCallback(async () => {
    if (placing || cart.length === 0) return;
    // Every refusal below SAYS something. A silent return here reads as a dead
    // button — staff tap Punch, nothing happens, and nothing on screen explains
    // it. That is the whole "it just doesn't punch" report.
    if (!billing.valid) {
      alert('Check the GSTIN and business name, or clear both to punch without an invoice.');
      return;
    }
    const voiceTableId = voiceSelectedTableIdRef.current;
    const effectiveTableId = voiceTableId || selectedTableId;
    const cafeSpotMode =
    (isCafe && orderMode === 'spot') || Boolean(voiceTableId);
    const isDeliveryMode = orderMode === 'delivery';
    if (cafeSpotMode && !effectiveTableId) {
  alert(`Please select a ${labels.table.toLowerCase()}`);
  return;
}
    if (isDeliveryMode) {
      if (!delivery.address.trim()) { alert('Enter a delivery address'); return; }
      if (!/^\d{6}$/.test(delivery.pinCode.trim())) { alert('Enter a valid 6-digit pincode'); return; }
      if (delivery.phone.trim() && !isValidPhone(delivery.phone)) { alert('Enter a valid 10-digit phone'); return; }
      const { error: feeError } = parseDeliveryFee(deliveryFee);
      if (feeError) { alert(feeError); return; }
    }
    // Validate captured contact when present (can't OTP-verify, but the format must be real).
    if (captureCustomer) {
      if (customerPhone.trim() && !isValidPhone(customerPhone)) {
        alert('Enter a valid 10-digit mobile number, or clear the phone field.');
        return;
      }
      if (customerName.trim() && !isValidCustomerName(customerName)) {
        alert('Enter a valid customer name, or clear the name field.');
        return;
      }
    }
    setPlacing(true);
    try {
      const payload = {
        customerName: captureCustomer ? (customerName.trim() || undefined) : undefined,
        customerPhone: captureCustomer ? (customerPhone.trim() || undefined) : (isDeliveryMode ? delivery.phone.trim() || undefined : undefined),
        items: cart.map((c) => ({
          menuItemId: c.menuItemId,
          quantity: c.quantity,
          variantKey: c.variantKey,
          // Server contract: variant price ONLY. The server re-resolves
          // selectedModifiers and adds the add-on total itself.
          price: c.price,
          // Strip display-only fields (label, priceAdjust) — server resolves them.
          ...(c.selectedModifiers?.length
            ? {
                selectedModifiers: c.selectedModifiers.map((m) => ({
                  modifierGroupId: m.modifierGroupId,
                  optionId: m.optionId,
                })),
              }
            : {}),
        })),
        billing: billing.isB2B
          ? { gstin: billing.gstin, legalName: billing.legalName, isB2B: true }
          : undefined,
        // Which till rang this. Counter orders share one table, so the device is the
        // only thing that can tell the Main counter from the Toy shop when the bill
        // needs to print at the right one.
        deviceId: getDeviceId(),
      };
      if (isDeliveryMode) {
        payload.orderType = 'delivery';
        payload.delivery = {
          address: delivery.address.trim(),
          landmark: delivery.landmark.trim() || undefined,
          pinCode: delivery.pinCode.trim(),
          phone: delivery.phone.trim() || undefined,
        };
        payload.deliveryCharge = parseDeliveryFee(deliveryFee).fee;
      } else if (cafeSpotMode) {
        payload.tableId = effectiveTableId;
      } else {
        payload.orderType = 'counter';
        payload.isTakeaway = isCafe ? true : isTakeaway;
      }
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/manual`, payload);
      const token = data.tokenNumber || data.orderNumber;
      if (cafeSpotMode) {
  const t = tables.find(
    (x) => String(x._id) === String(effectiveTableId)
  );
  setFlashTableLabel(t ? String(t.tableNumber ?? '') : '');
} else {
  setFlashTableLabel('');
}
      setTokenFlash(token);
      setCart([]);
setCustomerName('');
setCustomerPhone('');
setIsTakeaway(false);
voiceSelectedTableIdRef.current = '';
setSelectedTableId('');
      setBilling({ gstin: null, legalName: null, isB2B: false, valid: true });
      setDelivery({ address: '', landmark: '', pinCode: '', phone: '' });
      setDeliveryFee(''); setDeliveryEta(null); setDeliveryNote('');
      setCartSheetOpen(false);
      fetchTables();
      setTimeout(() => setTokenFlash(null), 3000);
    } catch (err) {
      alert(err?.response?.data?.error || 'Failed to place order');
    } finally {
      setPlacing(false);
    }
  }, [placing, cart, restaurantId, isTakeaway, customerName, customerPhone, captureCustomer, isCafe, orderMode, selectedTableId, tables, labels, fetchTables, billing, delivery, deliveryFee]);

  // ── Sling voice (Fast POS ears) ─────────────────────────────────────────────
  const voiceEnabled = voiceAgentOn(restaurant);
  const awaitingPunchRef = useRef(false);
  const voiceSelectedTableIdRef = useRef('');
  const voiceItemPhraseRef = useRef('');

  const speak = useCallback((text) => {
    // One Sling mouth — shared channel (no overlapping lines, echo-guarded mic).
    speakText(restaurantId, text);
  }, [restaurantId]);

  const logCorrection = useCallback((transcript, itemPhrase, chosenItemId) => {
    axios.post(`/restaurants/${restaurantId}/pos/voice/correction`, { transcript, itemPhrase, chosenItemId }).catch(() => {});
  }, [restaurantId]);

  const handleVoiceAction = useCallback(({ action, transcript, kind }) => {
    // While armed for punch confirmation, the next utterance is a yes/no, not a command.
    if (awaitingPunchRef.current) {
      if (isAffirmative(transcript, CONFIRM_PUNCH)) { awaitingPunchRef.current = false; placeOrder(); return; }
      if (isNegative(transcript)) { awaitingPunchRef.current = false; speak('Theek hai, cancel'); return; }
      return; // ignore ambiguous speech while armed
    }
    // The upsell loop: Sling suggested "chai bhi" out loud, staff asked the customer,
    // customer said haan. Only a bare yes right after that offer accepts it. Not logged
    // as a voice correction: "haan" is not a name for the dish.
    const coachStore = useSlingCoachStore.getState();
    const sug = coachStore.addHandler && suggestionToAccept({
      coach: coachStore.coach, askedKey: coachStore.askedKey, askedAt: coachStore.askedAt, transcript,
    });
    if (sug) {
      coachStore.clearAsked();
      coachStore.addHandler(sug);
      playEarcon();
      return;
    }
    if (kind === 'question') { speak(ASK_ELSEWHERE); return; }
    if (!action) return;
    // Server-decided: an answer to a permitted question, or a C9 refusal.
    if (action.action === 'speak') { speak(action.text || ''); return; }
    switch (action.action) {


case 'add_line': {
  console.log('[Chotu DEBUG] add_line action:', action);
  const r = resolveVoiceAddAction(menuItems, action);
  console.log('[Chotu DEBUG] resolved item:', r);

  if (r.kind === 'add') {
  for (let i = 0; i < r.qty; i++) {
    addToCart(r.item);
  }
  playEarcon();
  awaitingPunchRef.current = false;
  speak('Added');
}
    else if (r.kind === 'variant') {
    voiceItemPhraseRef.current = transcript;
    setVariantModal(r.item);
    speak('Kaunsa variant chahiye?');
  } else if (r.kind === 'clarify') {
    speak((r.candidates || []).map((c) => c.name).join(' ya ') + '?');
  } else {
    speak('Samajh nahi aaya, dobara bolein');
  }

  break;
}


      case 'add_multi': {
  const added = [];
  const missed = [];

  for (const line of action.lines || []) {
    if (line.clarify || !line.itemId) {
      if (line.phrase) missed.push(line.phrase);
      continue;
    }

    const item = menuById.get(String(line.itemId));
    if (!item) {
      missed.push(line.name || line.itemId);
      continue;
    }

    const qty = Math.max(1, Number(line.qty) || 1);

    if (item.priceVariants?.length) {
      setVariantModal(item);
      voiceItemPhraseRef.current = transcript;
      continue;
    }

    for (let i = 0; i < qty; i++) addToCart(item);
    added.push(`${qty} ${item.name}`);
  }

  if (added.length) {
  playEarcon();
  speak('Added');
} else {
  speak(`Menu mein item nahi mila: ${missed.join(', ') || 'dubara boliye'}`);
}

  break;
}

case 'open_table': {
  const spokenTable = String(action.table ?? '')
    .trim()
    .toLowerCase()
    .replace(/\b(table|number|no|pe|par)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tableNumberMap = {
    ek: '1',
    do: '2',
    teen: '3',
    tin: '3',
    chaar: '4',
    char: '4',
    paanch: '5',
    panch: '5',
    cheh: '6',
    saat: '7',
    aath: '8',
    nau: '9',
    das: '10',
  };

  const normalizedTable = tableNumberMap[spokenTable] ?? spokenTable;

  const table = (tables || []).find(
    (t) => String(t.tableNumber).trim() === normalizedTable
  );

  if (!table) {
    speak(`Table ${action.table} nahi mila`);
    break;
  }

  // Select the table and explicitly choose dine-in.
const tableId = String(table._id);
voiceSelectedTableIdRef.current = tableId;
setSelectedTableId(tableId);
setOrderMode('spot');
setIsTakeaway(false);

  playEarcon();

if (!action.then) {
  speak(`Table ${table.tableNumber} select kar diya`);
}

  if (action.then) {
    // Wait for the table selection to render before processing the next action.
    requestAnimationFrame(() => {
      handleVoiceAction({ action: action.then, transcript });
    });
  }

  break;
}

      case 'clarify':
        // The server words every clarify (#267); the old join said just "?" with no candidates.
        speak(action.text || ((action.candidates || []).length
          ? (action.candidates || []).map((c) => c.name).join(' ya ') + '?'
          : 'Samajh nahi aaya, dubara boliye'));
        break;
      // A server-decided line: an answer to a permitted question, a table's bill
      // read off the table (#267), or a C9 refusal. Dropping it left the captain
      // with silence after asking something Chotu could answer.
      case 'speak':
        if (action.text) speak(action.text);
        break;
      case 'speak_total':
        speak(`Total ${Math.round(cartTotal)} rupees`);
        break;
      case 'repeat_order': {
  const currentCart = cartRef.current || [];

  console.log('[REPEAT DEBUG] currentCart:', currentCart);

  speak(
    currentCart.length > 0
      ? currentCart
          .map((item) => `${item.quantity} ${item.name}`)
          .join(', ')
      : 'Cart khaali hai'
  );
  break;
}
      case 'speak_order':
        speak(cart.length ? cart.map((c) => `${c.quantity} ${c.name}`).join(', ') : 'Order khaali hai');
        break;
      case 'punch':
        if (!cart.length) { speak('Cart khaali hai'); break; }
        awaitingPunchRef.current = true;
        speak(`${cartCount} items, punch kar doon? Haan ya na bolein`);
        break;
      case 'wake_only':
        playEarcon(880, 120);
        speak('Haan boliye');
        break;
      default:
        break;
    }
  }, [
  menuItems,
  menuById,
  tables,
  isCafe,
  cart,
  cartCount,
  cartTotal,
  addToCart,
  placeOrder,
  speak,
  logCorrection,
]);

  // Bridge native Android Chotu actions into the active Fast POS.
  useEffect(() => {
    const onChotuAction = (event) => {
      const detail = event?.detail;
      if (!detail?.action) return;

      console.info('[Chotu Android] action received:', detail.action);

      handleVoiceAction({
        action: detail.action,
        transcript: detail.transcript || '',
      });
    };

    window.addEventListener('chotu:action', onChotuAction);
    return () => window.removeEventListener('chotu:action', onChotuAction);
  }, [handleVoiceAction]);



    // Custom wake phrase configuration for Fast POS demo
  const customWake = restaurant?.settings?.customWakeWord || {};
  const customWakeEnabled =
    !!customWake.enabled && !!customWake.phrase?.trim();

  const { voiceOn, muted, lastHeard, toggleMute, start: startVoice } = useSlingPosVoice({
    restaurantId,
    enabled: !!voiceEnabled,
    onAction: handleVoiceAction,
    autoStart: false,

    // Use transcript detection for the custom phrase.
    // The existing ONNX model continues to handle Chotu by default.
    customWakePhrase: customWakeEnabled ? customWake.phrase : '',

    createWakeEngine: customWakeEnabled
      ? undefined
      : wakeEngineFor(resolveWakeConfig(restaurant, import.meta.env)),

    ...(serverDraftOn(restaurant) ? { postUtterance: postTurn } : {}),
  });

  const catIdxRef = useRef(0);
  useEffect(() => {
    catIdxRef.current = categories.indexOf(activeCategory);
  }, [activeCategory, categories]);

  useEffect(() => {
    const handler = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        const idx = parseInt(e.key) - 1;
        if (filteredItems[idx]) handleItemClick(filteredItems[idx]);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const dir = e.shiftKey ? -1 : 1;
        const next = (catIdxRef.current + dir + categories.length) % categories.length;
        setActiveCategory(categories[next]);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        placeOrder();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setCart([]);
      } else if (e.key === 'F1') {
        e.preventDefault();
        setIsTakeaway((v) => !v);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [filteredItems, categories, handleItemClick, placeOrder]);

  if (gateLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-50 text-gray-500">
        Loading…
      </div>
    );
  }

  if (restaurant && !hasPlanFeature(restaurant, 'fastPos')) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <PageHeader title="Fast POS" description="Large-tile counter POS for fast counter punch-through." />
        <Card className="border-l-4 border-l-primary-500">
          <p className="text-gray-700">Upgrade your plan to use Fast POS.</p>
          <p className="mt-2 text-sm text-gray-500">Contact us for a demo or to upgrade.</p>
        </Card>
      </div>
    );
  }

  if (tokenFlash) {
    const subLine = flashTableLabel
      ? `${labels.table} ${flashTableLabel}`
      : isCafe
        ? 'Takeaway'
        : (isTakeaway ? 'Takeaway' : 'Eat Here');
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-green-50 px-4 text-center">
        <p className="text-sm font-medium uppercase tracking-wider text-green-600">Order Placed</p>
        <p className="mt-2 text-7xl font-black text-green-700 sm:text-8xl">#{tokenFlash}</p>
        <p className="mt-4 text-gray-500">{subLine}</p>
      </div>
    );
  }

  const cartList = (
    cart.length === 0 ? (
      <p className="text-sm text-gray-400">No items yet</p>
    ) : (
      <ul className="space-y-2">
        {cart.map((c) => (
          <li key={c._cartKey} className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-medium text-gray-800">{c.name}</p>
              {c.variantLabel && <p className="text-xs text-gray-500">{c.variantLabel}</p>}
              {c.selectedModifiers?.length > 0 && (
                <p className="text-xs text-gray-500">{c.selectedModifiers.map((m) => m.label).join(', ')}</p>
              )}
              <p className="text-xs text-gray-500">₹{(c.price + (c.modifierTotal || 0)) * c.quantity}</p>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => updateQty(c._cartKey, -1)} className="h-8 w-8 rounded-full bg-gray-200 font-bold text-gray-600">-</button>
              <span className="w-6 text-center text-sm font-semibold">{c.quantity}</span>
              <button onClick={() => updateQty(c._cartKey, 1)} className="h-8 w-8 rounded-full bg-primary-100 font-bold text-primary-700">+</button>
            </div>
          </li>
        ))}
      </ul>
    )
  );

  /**
   * The order modes, defined once.
   *
   * Rendered in two places — a mobile bar at the top of the menu and the cart
   * footer — so they must come from one list or they will drift. `channel` is the
   * serviceChannel the guard checks; `apply` is the state change.
   */
  const orderModes = isCafe
    ? [
        { key: 'spot', label: labels.table, channel: 'dine_in', on: orderMode === 'spot',
          active: 'bg-primary-600 text-white', apply: () => setOrderMode('spot') },
        { key: 'takeaway', label: 'Takeaway', channel: 'takeaway', on: orderMode === 'takeaway',
          active: 'bg-orange-500 text-white', apply: () => { setOrderMode('takeaway'); setSelectedTableId(''); } },
        ...(deliveryAvailable ? [{ key: 'delivery', label: 'Delivery', channel: 'delivery', on: orderMode === 'delivery',
          active: 'bg-blue-600 text-white', apply: () => { setOrderMode('delivery'); setSelectedTableId(''); } }] : []),
      ]
    : [
        { key: 'eatin', label: 'Eat Here', channel: 'dine_in', on: orderMode !== 'delivery' && !isTakeaway,
          active: 'bg-primary-600 text-white', apply: () => { setOrderMode('spot'); setIsTakeaway(false); } },
        { key: 'takeaway', label: 'Takeaway', channel: 'takeaway', on: orderMode !== 'delivery' && isTakeaway,
          active: 'bg-orange-500 text-white', apply: () => { setOrderMode('spot'); setIsTakeaway(true); } },
        ...(deliveryAvailable ? [{ key: 'delivery', label: 'Delivery', channel: 'delivery', on: orderMode === 'delivery',
          active: 'bg-blue-600 text-white', apply: () => { setOrderMode('delivery'); setIsTakeaway(false); } }] : []),
      ];

  /**
   * Mobile-only mode bar, pinned above search and categories.
   *
   * On a phone the only copy of this used to live inside the cart sheet — and the
   * sheet cannot even be opened while the cart is empty ("Cart empty — tap items
   * to add" is not a button). So the mode could not be chosen until after items
   * were punched, which is backwards: the mode filters the menu by service type
   * and, where channel pricing is set up, decides the price of every line.
   */
  const modeBar = (
    <div className="shrink-0 border-b bg-white px-3 py-2">
      <div className="flex gap-1.5" role="group" aria-label="Order mode">
        {orderModes.map((m) => (
          <button
            key={m.key}
            type="button"
            aria-pressed={m.on}
            onClick={() => trySetChannel(m.channel, m.apply)}
            className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${m.on ? m.active : 'bg-gray-100 text-gray-600'}`}
          >
            {m.label}
          </button>
        ))}
      </div>
      {isCafe && orderMode === 'spot' && (
        <label className="mt-2 block">
          <span className="sr-only">{labels.table}</span>
          <select
            value={selectedTableId}
            onChange={(e) => setSelectedTableId(e.target.value)}
            className={`w-full rounded-lg border px-3 py-2 text-sm ${selectedTableId ? 'border-gray-200 bg-white text-gray-900' : 'border-orange-300 bg-orange-50 text-orange-800'}`}
          >
            <option value="">Choose a {labels.table.toLowerCase()}…</option>
            {tables.map((t) => {
              const id = t._id?.toString?.() ?? t._id;
              const busy = !!(t.activeSession || t.hasActiveSession || t.status === 'occupied');
              return <option key={id} value={id}>{labels.table} {t.tableNumber}{busy ? ' · running' : ''}</option>;
            })}
          </select>
        </label>
      )}
    </div>
  );

  const cartFooter = (
    <div className="space-y-3">
      {cartGst && (
        <div className="space-y-0.5 text-[13px] text-gray-500">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="tabular-nums">{rupees2(cartGst.taxableValue)}</span>
          </div>
          <div className="flex justify-between">
            <span>CGST @ {cartGst.cgstPercent.toFixed(1)}%</span>
            <span className="tabular-nums">{rupees2(cartGst.cgstAmount)}</span>
          </div>
          <div className="flex justify-between">
            <span>SGST @ {cartGst.sgstPercent.toFixed(1)}%</span>
            <span className="tabular-nums">{rupees2(cartGst.sgstAmount)}</span>
          </div>
          {cartGst.roundOff !== 0 && (
            <div className="flex justify-between">
              <span>Round off</span>
              <span className="tabular-nums">{cartGst.roundOff > 0 ? '+' : ''}{cartGst.roundOff.toFixed(2)}</span>
            </div>
          )}
        </div>
      )}
      <div className="flex justify-between text-lg font-bold">
        <span>Total</span>
        <span>₹{cartGst ? cartGst.grandTotal : cartTotal}</span>
      </div>

      {isCafe ? (
        <>
          {/* Desktop order mode controls */}
          {!isNarrow && (
            <div className="flex gap-2">
              <button
                onClick={() =>
                  trySetChannel('dine_in', () => {
                    setOrderMode('spot');
                    setIsTakeaway(false);
                  })
                }
                className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                  orderMode === 'spot' && !isTakeaway
                    ? 'bg-primary-600 text-white'
                    : 'bg-gray-100 text-gray-600'
                }`}
              >
                {labels.table}
              </button>

              <button
                onClick={() =>
                  trySetChannel('takeaway', () => {
                    setOrderMode('spot');
                    setIsTakeaway(true);
                    setSelectedTableId('');
                    voiceSelectedTableIdRef.current = '';
                  })
                }
                className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                  isTakeaway
                    ? 'bg-orange-500 text-white'
                    : 'bg-gray-100 text-gray-600'
                }`}
              >
                Takeaway
              </button>

              {deliveryAvailable && (
                <button
                  onClick={() =>
                    trySetChannel('delivery', () => {
                      setOrderMode('delivery');
                      setIsTakeaway(false);
                      setSelectedTableId('');
                      voiceSelectedTableIdRef.current = '';
                    })
                  }
                  className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                    orderMode === 'delivery'
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  Delivery
                </button>
              )}
            </div>
          )}

          {!isNarrow && orderMode === 'spot' && !isTakeaway && (
            <div className="mt-2">
              <p className="mb-2 text-xs font-semibold text-gray-600">
                Select {labels.table}
              </p>

              {tables.length === 0 ? (
                <p className="rounded-lg border border-dashed border-gray-300 bg-gray-50 px-3 py-3 text-xs text-gray-500">
                  No {labels.table.toLowerCase()}s configured. Add them in Tables settings.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-gray-200 bg-gray-50 p-2">
                  <div className="grid grid-cols-4 gap-1.5">
                    {tables.map((t) => {
                      const id = String(t._id);
                      const busy = !!(
                        t.activeSession ||
                        t.hasActiveSession ||
                        t.status === 'occupied'
                      );
                      const isSelected =
                        String(selectedTableId) === id ||
                        String(voiceSelectedTableIdRef.current) === id;

                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            voiceSelectedTableIdRef.current = id;
                            setSelectedTableId(id);
                          }}
                          className={`relative rounded-md border px-2 py-2 text-xs font-semibold transition ${
                            isSelected
                              ? 'border-primary-600 bg-primary-600 text-white'
                              : busy
                                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:border-amber-400'
                                : 'border-gray-200 bg-white text-gray-800 hover:border-primary-400'
                          }`}
                          title={`${labels.table} ${t.tableNumber}`}
                        >
                          {labels.table} {t.tableNumber}
                          {busy && !isSelected && (
                            <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex gap-2">
            <button
              onClick={() =>
                trySetChannel('dine_in', () => {
                  setOrderMode('spot');
                  setIsTakeaway(false);
                })
              }
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                orderMode === 'spot' && !isTakeaway
                  ? 'bg-primary-600 text-white'
                  : 'bg-gray-100 text-gray-600'
              }`}
            >
              Eat Here
            </button>

            <button
              onClick={() =>
                trySetChannel('takeaway', () => {
                  setOrderMode('spot');
                  setIsTakeaway(true);
                  setSelectedTableId('');
                  voiceSelectedTableIdRef.current = '';
                })
              }
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                isTakeaway
                  ? 'bg-orange-500 text-white'
                  : 'bg-gray-100 text-gray-600'
              }`}
            >
              Takeaway
            </button>

            {deliveryAvailable && (
              <button
                onClick={() =>
                  trySetChannel('delivery', () => {
                    setOrderMode('delivery');
                    setIsTakeaway(false);
                    setSelectedTableId('');
                    voiceSelectedTableIdRef.current = '';
                  })
                }
                className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                  orderMode === 'delivery'
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-100 text-gray-600'
                }`}
              >
                Delivery
              </button>
            )}
          </div>

          {orderMode === 'spot' && !isTakeaway && (
            <div className="mt-2">
              <p className="mb-2 text-xs font-semibold text-gray-600">
                Select {labels.table}
              </p>

              {tables.length === 0 ? (
                <p className="rounded-lg border border-dashed border-gray-300 bg-gray-50 px-3 py-3 text-xs text-gray-500">
                  No tables configured. Add them in Tables settings.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-gray-200 bg-gray-50 p-2">
                  <div className="grid grid-cols-4 gap-1.5">
                    {tables.map((t) => {
                      const id = String(t._id);
                      const busy = !!(
                        t.activeSession ||
                        t.hasActiveSession ||
                        t.status === 'occupied'
                      );
                      const isSelected =
                        String(selectedTableId) === id ||
                        String(voiceSelectedTableIdRef.current) === id;

                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            voiceSelectedTableIdRef.current = id;
                            setSelectedTableId(id);
                          }}
                          className={`relative rounded-md border px-2 py-2 text-xs font-semibold transition ${
                            isSelected
                              ? 'border-primary-600 bg-primary-600 text-white'
                              : busy
                                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:border-amber-400'
                                : 'border-gray-200 bg-white text-gray-800 hover:border-primary-400'
                          }`}
                          title={`${labels.table} ${t.tableNumber}`}
                        >
                          {labels.table} {t.tableNumber}
                          {busy && !isSelected && (
                            <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}



      {orderMode === 'delivery' && (
        <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
          <input type="text" placeholder="Delivery address" value={delivery.address}
            onChange={(e) => setDelivery((d) => ({ ...d, address: e.target.value }))}
            className="w-full rounded-lg border px-3 py-2 text-sm" />
          <input type="text" placeholder="Landmark (optional)" value={delivery.landmark}
            onChange={(e) => setDelivery((d) => ({ ...d, landmark: e.target.value }))}
            className="w-full rounded-lg border px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <input type="tel" inputMode="numeric" placeholder="Pincode" value={delivery.pinCode}
              onChange={(e) => setDelivery((d) => ({ ...d, pinCode: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
              onBlur={checkDeliveryFee}
              className="w-28 rounded-lg border px-3 py-2 text-sm" />
            <input type="tel" inputMode="tel" placeholder="Phone" value={delivery.phone}
              onChange={(e) => setDelivery((d) => ({ ...d, phone: e.target.value }))}
              className="flex-1 rounded-lg border px-3 py-2 text-sm" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">Delivery fee ₹</span>
            <input type="number" min="0" max="5000" placeholder="0" value={deliveryFee}
              onChange={(e) => setDeliveryFee(e.target.value)}
              aria-invalid={parseDeliveryFee(deliveryFee).error ? 'true' : undefined}
              className={`w-24 rounded-lg border px-3 py-2 text-sm ${parseDeliveryFee(deliveryFee).error ? 'border-red-400' : ''}`} />
            {checkingDelivery && <span className="text-xs text-gray-400">checking…</span>}
            {deliveryEta != null && <span className="text-xs text-gray-500">~{deliveryEta} min</span>}
          </div>
          {parseDeliveryFee(deliveryFee).error && <p role="alert" className="text-xs text-red-600">{parseDeliveryFee(deliveryFee).error}</p>}
          {deliveryNote && <p className="text-xs text-amber-600">{deliveryNote}</p>}
        </div>
      )}
      <B2BInvoiceFields value={billing} onChange={setBilling} />
      <button
        onClick={placeOrder}
        // Only the two states the staff member can SEE. A missing spot or a
        // half-typed GSTIN used to disable this silently, which also stopped
        // placeOrder's own explanation from ever running.
        disabled={placing || cart.length === 0}
        className="w-full rounded-xl bg-green-600 py-3 text-base font-bold text-white transition hover:bg-green-700 disabled:opacity-50"
      >
        {placing ? 'Placing...' : 'Place Order'}
      </button>
    </div>
  );

  return (
    // h-[100dvh], not h-screen: with the keyboard open the dynamic viewport is the
    // visible area, so the column and its fixed bottom cart bar stay above the keyboard.
    <div className="flex h-[100dvh] flex-col bg-gray-50">
      <div className="shrink-0 border-b bg-white px-3 py-2 sm:px-4 sm:py-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('pos')}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition sm:px-4 sm:py-2 ${
              activeTab === 'pos' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'
            }`}
          >
            Quick POS
          </button>
          {hasPlanFeature(restaurant, 'fastPos') && (
            <button
              type="button"
              onClick={() => setActiveTab('layout')}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition sm:px-4 sm:py-2 ${
                activeTab === 'layout' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'
              }`}
            >
              Configure Layout
            </button>
          )}
          {voiceEnabled && (
            <button
              type="button"
              onClick={() => { if (!voiceOn) startVoice(); else toggleMute(); }}
              aria-label={muted ? 'Voice muted' : (voiceOn ? 'Voice listening' : 'Start voice')}
              aria-pressed={voiceOn && !muted}
              className={`ml-auto flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${
                voiceOn && !muted ? 'border-green-300 bg-green-50 text-green-700' : 'border-gray-300 bg-white text-gray-600'
              }`}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
                <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v3" />
              </svg>
              <span className="max-w-[10rem] truncate">{voiceOn && !muted ? (lastHeard || 'Sunn raha…') : 'Voice'}</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'layout' ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-4xl p-4 sm:p-6">
            <TreeFlowBuilder
              getUrl="/restaurants/me/fast-pos-flow"
              putUrl="/restaurants/me/fast-pos-flow"
              enableLabel="Enable fast POS layout"
            />
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {incomingOrders.length > 0 && (
            <div className="shrink-0 border-b border-indigo-100 bg-indigo-50/60 px-3 py-2 sm:px-4">
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-700">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" /><path d="M3 6h18" /><path d="M16 10a4 4 0 0 1-8 0" />
                </svg>
                Incoming (self-order)
              </p>
              <div className="flex flex-wrap gap-2">
                {incomingOrders.map((o) => {
                  const paid = o.payment?.status === 'paid';
                  return (
                    <div key={o._id} className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 shadow-sm">
                      <span className="text-sm font-bold text-gray-900">#{o.tokenNumber || o.orderNumber}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${paid ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>
                        {paid ? 'PAID' : `COLLECT ₹${o.total ?? 0}`}
                      </span>
                      {!paid && (
                        <button
                          type="button"
                          onClick={() => settleIncoming(o._id)}
                          disabled={settlingId === o._id}
                          className="rounded-full bg-green-600 px-2.5 py-0.5 text-[10px] font-semibold text-white transition hover:bg-green-700 disabled:opacity-50"
                        >
                          {settlingId === o._id ? '…' : 'Settle'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {billOnRequest && billsOrders.length > 0 && (
            <div className="shrink-0 border-b border-amber-100 bg-amber-50/60 px-3 py-2 sm:px-4">
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6" /><path d="M9 13h6" /><path d="M9 17h6" />
                </svg>
                Bills
              </p>
              <div className="flex flex-wrap gap-2">
                {billsOrders.map((o) => {
                  const sent = !!o.billRequestedAt;
                  return (
                    <div key={o._id} className="flex items-center gap-2 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 shadow-sm">
                      <span className="text-sm font-bold text-gray-900">#{o.tokenNumber || o.orderNumber}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${sent ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>
                        {sent ? `SENT · ₹${o.total ?? 0}` : `₹${o.total ?? 0}`}
                      </span>
                      {sent ? (
                        <button
                          type="button"
                          onClick={() => setBillsSettleOrder(o)}
                          className="rounded-full bg-green-600 px-2.5 py-0.5 text-[10px] font-semibold text-white transition hover:bg-green-700"
                        >
                          Settle
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => sendBill(o._id)}
                          disabled={sendingBillId === o._id}
                          className="rounded-full bg-amber-600 px-2.5 py-0.5 text-[10px] font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
                        >
                          {sendingBillId === o._id ? '…' : 'Send Bill'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {isNarrow && modeBar}
          {captureCustomer && (
            <div className="shrink-0 border-b bg-white px-3 py-2 sm:px-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  placeholder="Customer name"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  autoComplete="off"
                  className="flex-1 rounded-lg border px-3 py-2 text-sm"
                />
                <input
                  type="tel"
                  inputMode="tel"
                  placeholder="Phone (optional)"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  autoComplete="off"
                  className="rounded-lg border px-3 py-2 text-sm sm:w-44"
                />
              </div>
            </div>
          )}

          <div className="shrink-0 border-b bg-white px-3 py-2 sm:px-4">
            <div className="relative">
              <svg
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
              >
                <path fillRule="evenodd" d="M9 3a6 6 0 104.472 10.03l3.249 3.248a1 1 0 001.414-1.414l-3.248-3.249A6 6 0 009 3zm-4 6a4 4 0 118 0 4 4 0 01-8 0z" clipRule="evenodd" />
              </svg>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search menu items…"
                autoComplete="off"
                className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2 pl-9 pr-9 text-sm focus:border-primary-400 focus:bg-white focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                >
                  <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor"><path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
                </button>
              )}
            </div>
          </div>

          <div className="shrink-0 border-b bg-white px-3 py-2 sm:px-4">
            <div className="flex items-center gap-2 overflow-x-auto">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setActiveCategory(cat)}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium transition sm:px-4 ${
                    activeCategory === cat
                      ? 'bg-primary-600 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {showFrequent && frequentShown.length > 0 && (
            <div className="shrink-0 border-b bg-yellow-50 px-3 py-2 sm:px-4">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase text-yellow-700">Frequent</span>
                <div className="flex gap-2 overflow-x-auto">
                  {frequentShown.map((item) => (
                    <button
                      key={item._id}
                      onClick={() => handleItemClick(item)}
                      className="whitespace-nowrap rounded-lg border border-yellow-200 bg-white px-3 py-1 text-sm font-medium text-gray-800 hover:bg-yellow-100"
                    >
                      {item.name} · ₹{channelPrice(item, pricingChannel) ?? item.price}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="flex min-h-0 flex-1">
            <div ref={posScrollRef} className="flex-1 overflow-y-auto overscroll-contain p-3 pb-24 sm:p-4 md:pb-4">
              <PullIndicator state={pull.state} distance={pull.distance} />
              {filteredItems.length === 0 ? (
                <p className="mt-8 text-center text-sm text-gray-400">
                  {query ? `No items match "${query}"` : 'No items in this category'}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
                  {filteredItems.map((item, idx) => {
                    const soldOut = item.isAvailable === false;
                    return (
                    <button
                      key={item._id}
                      onClick={() => handleItemClick(item)}
                      disabled={soldOut}
                      aria-disabled={soldOut}
                      className={`relative flex flex-col items-center rounded-xl border bg-white p-3 text-center shadow-sm transition sm:p-4 ${soldOut ? 'cursor-not-allowed opacity-60' : 'hover:shadow-md'}`}
                    >
                      {soldOut && (
                        <span className="absolute inset-x-0 top-2 z-10 mx-auto w-max rounded bg-gray-800 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                          Out of stock
                        </span>
                      )}
                      {item.priceVariants?.length > 0 && !soldOut && (
                        <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-blue-500" />
                      )}
                      {item.isCombo && (
                        <span className="absolute left-2 top-2 rounded bg-orange-500 px-1.5 py-0.5 text-[10px] font-bold text-white">COMBO</span>
                      )}
                      {showImages && (
                        item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt=""
                            loading="lazy"
                            className="mb-2 h-16 w-16 rounded-lg object-cover sm:h-20 sm:w-20"
                          />
                        ) : (
                          <div className="mb-2 flex h-16 w-16 items-center justify-center rounded-lg bg-gray-100 text-[10px] uppercase tracking-wide text-gray-400 sm:h-20 sm:w-20">
                            No image
                          </div>
                        )
                      )}
                      <span className={`mb-0.5 h-2.5 w-2.5 rounded-full ${item.isVeg ? 'bg-green-500' : 'bg-red-500'}`} />
                      <span className="line-clamp-2 text-sm font-semibold text-gray-800">{item.name}</span>
                      <span className="mt-1 text-base font-bold text-gray-900">
                        ₹{channelPrice(item, pricingChannel) ?? item.price}
                      </span>
                      <span className="mt-1 hidden text-xs text-gray-400 sm:inline">{idx + 1}</span>
                    </button>
                    );
                  })}
                </div>
              )}
              {/* Names the CURRENT channel, so staff know where the missing dish
                  went instead of assuming it was deleted. */}
              {serviceTypesOn && hiddenCount > 0 && (
                <p className="px-1 pt-3 text-xs text-gray-500">{hiddenHint(hiddenCount, serviceChannel)}</p>
              )}
            </div>

            <div className="hidden w-80 shrink-0 flex-col border-l bg-white md:flex">
              <div className="flex-1 overflow-y-auto p-4">
                <h3 className="mb-3 text-sm font-semibold uppercase text-gray-500">Cart</h3>
                {cartList}
              </div>
              <div className="shrink-0 border-t p-4">
                {cartFooter}
              </div>
            </div>
          </div>

          {/* Mobile cart bar — fixed at viewport bottom, always visible on mobile */}
          <div
            className="fixed inset-x-0 bottom-0 z-30 border-t bg-white shadow-lg md:hidden"
            style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
          >
            {cart.length > 0 ? (
              <button
                type="button"
                onClick={() => setCartSheetOpen(true)}
                className="flex w-full items-center justify-between px-4 py-3"
              >
                <span className="inline-flex items-center gap-1.5 text-base font-semibold text-gray-800">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" />
                    <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                  </svg>
                  {cartCount} {cartCount === 1 ? 'item' : 'items'} · ₹{cartGst ? cartGst.grandTotal : cartTotal}
                </span>
                <span className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white">
                  View cart
                </span>
              </button>
            ) : (
              <div className="px-4 py-3 text-center text-sm text-gray-500">Cart empty — tap items to add</div>
            )}
          </div>

          {/* Mobile cart sheet overlay */}
          {cartSheetOpen && (
            <div
              className="fixed inset-0 z-40 flex flex-col bg-black/50 md:hidden"
              onClick={() => setCartSheetOpen(false)}
            >
              <div
                className="mt-auto flex max-h-[90vh] flex-col rounded-t-2xl bg-white"
                style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b px-4 py-3">
                  <h3 className="text-base font-semibold text-gray-800">Cart ({cartCount})</h3>
                  <button
                    type="button"
                    onClick={() => setCartSheetOpen(false)}
                    aria-label="Close cart"
                    className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                  >
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4">
                  {cartList}
                </div>
                <div className="shrink-0 border-t p-4">
                  {cartFooter}
                </div>
              </div>
            </div>
          )}

          {pickerItem && (
            <ItemPickerSheet
              item={pickerItem}
              effectivePrice={channelPrice(pickerItem, pricingChannel) ?? pickerItem.price}
              zoneVariant={null}
              channel={pricingChannel}
              spotZone={null}
              globalZoneCfg={null}
              onAdd={(line) => { addPickedLine(line); setPickerItem(null); }}
              onClose={() => setPickerItem(null)}
            />
          )}

          {variantModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setVariantModal(null)}>
              <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
                <h3 className="mb-4 text-lg font-semibold">{variantModal.name}</h3>
                <div className="space-y-2">
                  {variantModal.priceVariants?.map((v) => (
                    <button
                      key={v.key}
                      onClick={() => {
                        addToCart(variantModal, v.key, v.label, v.price);
                        // Voice opened this modal → log the pick as a correction + confirm with a blip.
                        if (voiceItemPhraseRef.current) { logCorrection(voiceItemPhraseRef.current, '', variantModal._id); playEarcon(); voiceItemPhraseRef.current = ''; }
                        setVariantModal(null);
                      }}
                      className="w-full rounded-lg border px-4 py-2 text-left text-sm hover:bg-gray-50"
                    >
                      <span className="font-medium">{v.label}</span>
                      <span className="float-right font-bold">₹{v.price}</span>
                    </button>
                  ))}
                </div>
                <button onClick={() => setVariantModal(null)} className="mt-4 w-full rounded-lg bg-gray-100 py-2 text-sm text-gray-600">
                  Cancel
                </button>
              </div>
            </div>
          )}

          {billsSettleOrder && (
            <SettleSheet
              mode="order"
              restaurantId={restaurantId}
              table={{ tableId: null, tableNumber: billsSettleOrder.tokenNumber || billsSettleOrder.orderNumber }}
              lineItems={(billsSettleOrder.items || []).map((it) => ({ name: it.name, quantity: it.quantity, price: it.price }))}
              total={billsSettleOrder.total}
              orderDiscountApplied={billsSettleOrder.discountAmount || 0}
              discounts={[]}
              upiId={restaurant?.paymentConfig?.upiId || null}
              primaryLabel="Settle & print bill"
              customerName={billsSettleOrder.customerName || undefined}
              customerPhone={billsSettleOrder.customerPhone || undefined}
              offers={[]}
              onConfirm={(payment, manualDiscount, offerPayload) => {
                const extra = offerPayload?.offerId
                  ? { offerId: offerPayload.offerId, ...(offerPayload.offerCode ? { offerCode: offerPayload.offerCode } : {}) }
                  : manualDiscount
                    ? { manualDiscount }
                    : {};
                settleBillsOrder(billsSettleOrder._id, { ...payment, ...extra });
              }}
              onClose={() => setBillsSettleOrder(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}
