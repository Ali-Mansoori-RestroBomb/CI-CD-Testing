// client/src/pages/owner/spotmap/OrderScreen.jsx
// Full-screen order entry for Fast POS — E3
// ui-ux-pro-max guidance applied:
//   • Touch targets min 44px (py-3 on category chips, h-11 on inputs, large Punch/Hold)
//   • 8dp spacing rhythm (gap-2, p-3, p-2)
//   • Explicit text colours — no colour inheritance
//   • Horizontal-scroll category bar: overflow-x-auto whitespace-nowrap, never wraps
//   • Category chips coloured from categoryColors prop (default slate-400)
//   • Inline SVGs only — no emoji
//   • Single primary CTA (Punch, blue-600); Hold is visually subordinate (white/border)
//   • Keycap badges rendered (behaviour wired in E4)
//   • Veg dot: green-500 circle on card top-right when isVeg
//   • Qty badge: blue-600 pill overlaying card top-right when qty > 0
//   • Shortcut hint bar (dark monospace strip at bottom of item pane)
// E9 — Responsive pass (ui-ux-pro-max §5 Layout & Responsive):
//   • Mobile-first: item grid 2 cols on narrow → 3 cols on md+
//   • Cart sidebar: hidden on narrow (< md), flex col on md+
//   • Sticky cart footer trigger: visible on narrow, hidden on md+
//   • No fixed pixel widths on outer containers (overflow-safe)

import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { getDeviceId } from '../../../services/offlineDevice.js';
import useCartHandoff from '../../../hooks/useCartHandoff.js';
import { CART_SURFACES } from '../../../services/cartHandoff.js';
import { getPendingWaitlistGuest } from '../../../api/spotmap.js';
import {
  PlusIcon,
  MinusIcon,
  CheckIcon,
  SearchIcon,
  StarIcon,
} from './spotIcons.jsx';
import SettleSheet from './SettleSheet.jsx';
import SignedInAvatar from '../../../components/ui/SignedInAvatar.jsx';
import ItemPickerSheet from './ItemPickerSheet.jsx';
import BogusPunchSheet from './BogusPunchSheet.jsx';
import { evaluateOffers } from './offerEligibility.js';
import { resolveAutoCombos } from './autoCombos.js';
import { isValidPhone, isValidCustomerName } from '../../../utils/phone.js';
import CustomerAutocomplete from './CustomerAutocomplete.jsx';
import { isChannelItem, channelVariant, channelPrice } from '../../../utils/channelPrice.js';
import { isZoneMenuItem as isZoneMenuItemBase, needsPicker as needsPickerBase, hasOptions as hasOptionsBase } from '../../../utils/menuItemPicker.js';
import { resolveZonePrice } from '../../../utils/zonePrice.js';
import { orderCategories } from '../../../utils/categoryOrder.js';
import { gstOnBase } from '../../../utils/orderBill.js';
import { rupees2 } from '../../../utils/money.js';
import CategoryArranger from './CategoryArranger.jsx';
import { useRefetchRestaurant } from '../../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../../config/plans.js';
import { upsellOn } from '../../../utils/upsellSurface.js';
import { getUpsellPairings, trackUpsell } from '../../../api/upsell.js';
import { channelFor, splitByChannel, hiddenHint, itemAllowedIn } from '../../../utils/serviceTypes.js';
import { useIsNarrow } from '../../../hooks/useIsNarrow.js';
import { fetchCartUpsell } from '../../../api/brain.js';
import { speakText } from '../../../services/slingSpeaker.js';
import useSlingPosVoice from '../voice/useSlingPosVoice.js';
import { ASK_ELSEWHERE } from '../voice/askElsewhere.js';
import { voiceAgentOn } from '../voice/voiceGate.js';
import { serverDraftOn, postTurn } from '../voice/serverDraft.js';
import { resolveWakeConfig } from '../voice/wakeConfig.js';
import { wakeEngineFor } from '../voice/wakeWord.js';
import { isAffirmative, isNegative, suggestionToAccept, CONFIRM_PUNCH, cancelNamesOtherTable, variantFromSpeech, normSpeech, isVariantQuestion, settleTurn, resolveOfferFromSpeech, resolveCartLineByPhrase } from '../voice/posVoiceLogic.js';
import { playEarcon } from '../voice/earcon.js';
import { useSlingCoachStore } from '../../../store/slingCoachStore.js';
import { flattenBillOrders } from './useSpotMapData.js';
import { parseDeliveryFee } from '../../../utils/deliveryFee.js';

/* ── inline SVG helpers ──────────────────────────────────────────────── */
function BackIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

function TagIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
      <circle cx="7" cy="7" r="1.5" />
    </svg>
  );
}

function XIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function PercentIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="19" y1="5" x2="5" y2="19" />
      <circle cx="6.5" cy="6.5" r="2.5" />
      <circle cx="17.5" cy="17.5" r="2.5" />
    </svg>
  );
}

/** Sparkle icon for the upsell strip header — no emoji. */
function SparkleIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 17l-6.2 4.3 2.4-7.4L2 9.4h7.6Z" />
    </svg>
  );
}

/** Placeholder image icon for upsell thumbs when no imageUrl. */
function ImgPlaceholderIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path d="m21 15-5-5L5 21" />
    </svg>
  );
}

/* ── helpers ─────────────────────────────────────────────────────────── */
const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

/** Stable, distinct fallback colour derived from the category name (so categories
 *  the owner hasn't explicitly coloured still differ from each other). */
function hashHue(name) {
  if (!name) return '#94a3b8';
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360}, 64%, 45%)`;
}

/** Returns the owner-picked colour for a category, else a stable per-name hue. */
function catColour(name, map) {
  return (map && map[name]) || hashHue(name);
}

/** Darken a hex colour slightly for text-on-coloured-chip legibility (#fff always safe on these hues) */

/* ── component ───────────────────────────────────────────────────────── */
/**
 * Props
 *   restaurantId  string
 *   target        { tableId?, label? }   — tableId present → dine-in spot; absent → counter
 *   menu          MenuItem[]
 *   favorites     MenuItem[]
 *   categoryColors { [categoryName]: string }
 *   fastOrderMode 'both' | 'dine_in' | 'takeaway'
 *   presetCharges  { name, type, value, enabled }[]
 *   discounts      { name, type, value, maxAmount? }[]  — passed to SettleSheet
 *   upiId          string | null                        — passed to SettleSheet
 *   offers         { name, description? }[]   — surfaced in offers strip
 *   onPunched(data)
 *   onBack()
 *   onHold(cart)
 *   restaurant    { settings?.fastPos? }    — optional; used for captureCustomer gate
 */
export default function OrderScreen({
  restaurantId,
  target = {},
  menu = [],
  favorites = [],
  categoryColors = {},
  fastOrderMode = 'both',
  presetCharges = [],
  discounts = [],
  upiId,
  offers = [],
  onPunched,
  onBack,
  onHold,
  restaurant,
  fastKeys = {},
  initialCart = [],
  fullscreen = false,
  voiceAutoStart = false,
  voiceInitialAction = null, // "table 4 pe do cappuccino" — the order half, dispatched on mount
  onVoiceInitialDone = null,
  user = null,
  /** Which Settings → Upsell switch this screen obeys: 'fastPos', or 'flashPos' when opened from Flash POS. */
  upsellSurface = 'fastPos',
}) {
  /* ── state ─────────────────────────────────────────────── */
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('favorites');
  const [cart, setCart] = useState(() => initialCart ?? []); // { menuItemId, name, price, quantity }
  const [charges, setCharges] = useState([]);
  const [showChargePanel, setShowChargePanel] = useState(false);
  const [adHocName, setAdHocName] = useState('');
  const [adHocAmount, setAdHocAmount] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  // A guest handed over their number to get seated off the waitlist — offer it
  // here instead of making the captain ask again. Never overwrites something
  // already typed (the `prev ||` guard), and is harmless to re-suggest on a
  // second round for the same table: it's still the same party.
  useEffect(() => {
    if (!target.tableId || !restaurantId) return;
    let cancelled = false;
    getPendingWaitlistGuest(restaurantId, target.tableId)
      .then((guest) => {
        if (cancelled || !guest) return;
        if (guest.name) setCustomerName((prev) => prev || guest.name);
        if (guest.phone) setCustomerPhone((prev) => prev || guest.phone);
      })
      .catch(() => { /* best-effort — a punch must never depend on this */ });
    return () => { cancelled = true; };
  }, [target.tableId, restaurantId]);
  const [isTakeaway, setIsTakeaway] = useState(fastOrderMode === 'takeaway');
  // Flash POS add-round mode: this cart joins an existing open token. No payment
  // path and no dine-in/takeaway toggle — the tab already decided both.
  const isAddRound = Boolean(target.continueOrderId);
  const addRoundLabel = `Add to token #${target.tokenNumber ?? ''}`.trim();

  /**
   * The half-typed order travels to the hub when the network drops, and comes back
   * out of the URL fragment on arrival.
   *
   * This is the DINE-IN punch screen — the surface a 70-table floor spends its
   * whole service on. The switch to the hub is automatic and has no countdown
   * (spec §3, "safe only because the in-flight cart travels with the navigation"),
   * so without this a captain standing at a table loses every line they have taken
   * the instant the line drops. The counter grid (ItemGridCart) publishes under its
   * own surface tag; the two must not be poured into each other, which is why this
   * screen has its own.
   *
   * Charges and the customer row ride along because they are typed here and punched
   * with the order, not after it. The spot itself does not: `switchToHub` reuses the
   * pathname, so the hub mounts the spot grid and the captain re-taps the table —
   * whatever they re-open is a visible draft with the destination in its header, and
   * it has to be reviewed before PUNCH either way.
   */
  useCartHandoff(
    CART_SURFACES.spotMapOrder,
    { items: cart, charges, customerName, customerPhone, isTakeaway },
    useCallback((handed) => {
      setCart(Array.isArray(handed.items) ? handed.items : []);
      setCharges(Array.isArray(handed.charges) ? handed.charges : []);
      setCustomerName(handed.customerName || '');
      setCustomerPhone(handed.customerPhone || '');
      setIsTakeaway(!!handed.isTakeaway);
    }, []),
  );

  const [isDelivery, setIsDelivery] = useState(false);
  /**
   * Where this order will actually land.
   *
   * A spot can be open while the order is set to Takeaway — that punches a
   * counter token and the order never appears on the spot. Rather than
   * interrupt a counter with a confirm dialog, the header just stops claiming
   * the spot, so what you see is what gets punched.
   */
  const punchDestination = (isDelivery)
    ? 'Delivery'
    : (isTakeaway ? 'Takeaway' : (target.label || (target.tableId ? 'Spot' : 'Counter')));
  const [delivery, setDelivery] = useState({ address: '', landmark: '', pinCode: '', phone: '' });
  const [deliveryFee, setDeliveryFee] = useState('');
  const [deliveryEta, setDeliveryEta] = useState(null);
  const [deliveryNote, setDeliveryNote] = useState('');
  const [checkingDelivery, setCheckingDelivery] = useState(false);
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [editingNoteLine, setEditingNoteLine] = useState(null); // cart lineKey whose note input is open
  // Synchronous in-flight guard. `placing` state can lag a render behind — offline,
  // a request resolves before React commits, so rapid re-entry reads a stale
  // `placing=false` and double-submits. The ref flips immediately, closing that race.
  const placingRef = useRef(false);
  // Counter-only: skip KOT on this punch
  const [skipKot, setSkipKot] = useState(false);
  /* ── open item: a dish the menu does not have, typed by name and price ── */
  const [openItemOpen, setOpenItemOpen] = useState(false);
  const [openItemName, setOpenItemName] = useState('');
  const [openItemPrice, setOpenItemPrice] = useState('');
  const [openItemQty, setOpenItemQty] = useState('1');
  // Counter-only: Pay & punch settle sheet
  const [showSettleSheet, setShowSettleSheet] = useState(false);
  const [bogusOpen, setBogusOpen] = useState(false);
  // E9: controls narrow-viewport slide-up cart sheet
  const [showCartSheet, setShowCartSheet] = useState(false);
  const [pendingTakeawayItem, setPendingTakeawayItem] = useState(null); // takeaway-only dish awaiting the channel switch
  const [showCustomer, setShowCustomer] = useState(false); // mobile: customer capture collapses behind a person-icon toggle
  // Offers: the selected offer _id (sent in punch payload as offerId)
  const [selectedOfferId, setSelectedOfferId] = useState(null);
  // Item currently shown in the variant/modifier picker sheet (null = closed)
  const [pickerItem, setPickerItem] = useState(null);
  // Work-area view: 'items' shows the item grid; 'offers' shows deal cards.
  // Search always overrides to show results regardless of this value.
  const [view, setView] = useState('items');

  /* ── refs ──────────────────────────────────────────────── */
  const searchRef = useRef(null);
  // Always holds the latest action callbacks + state the keydown handler needs,
  // so the handler registered once (no stale-closure bug on cart/customerName/etc.)
  const handlersRef = useRef({});
  /** Tracks last trigger itemId we fetched pairings for — avoids re-fetching when only qty changes. */
  const upsellTriggerRef = useRef(null);
  /** Tracks the suggestion set we last tracked impressions for (dedup key). */
  const impressionKeyRef = useRef('');

  /* ── upsell state ──────────────────────────────────────── */
  const [rawPairings, setRawPairings] = useState([]);

  /* ── derived ───────────────────────────────────────────── */
  const captureCustomer = restaurant?.settings?.fastPos?.captureCustomer !== false;
  // Photo grid vs dense text grid. Defaults OFF, matching the schema default —
  // this toggle previously only affected /qsr-pos, never the spot-map POS.
  const showImages = restaurant?.settings?.fastPos?.showImages === true;
  /** Ring a dish the menu does not have. Per-outlet; the server refuses the line otherwise. */
  const openItemsOn = restaurant?.flags?.openItems === true;
  const deliveryAvailable = (restaurant?.settings?.deliveryEnabled === true || restaurant?.segment === 'cloud_kitchen') && hasPlanFeature(restaurant, 'delivery');

  /** Settings → Upsell main switch AND this POS's own switch (and the plan). */
  const upsellEnabled = upsellOn(restaurant, upsellSurface);

  /** menuItemId of the most-recently-added cart item — drives the pairing seed. */
  const lastCartItemId = cart.length > 0 ? cart[cart.length - 1].menuItemId : null;

  /**
   * Up to 2 computed suggestions from the last fetch, excluding items already in cart.
   * Recomputes automatically when rawPairings or cart changes (useMemo).
   */
// (upsellSuggestions memo moved below menuById — it needs the lookup map)

  // ── AC / non-AC zone pricing ─────────────────────────────
  // Dual-path: new-model items (have zonePricingMode) use resolveZonePrice;
  // legacy items (ac/non_ac priceVariant keys) use the existing key lookup.
  // spotZone is binary ('ac' | null) for the new model.
  // priceZone keeps 'non_ac' for backward-compat with legacy items.
  const spotZone = target?.isAc === true ? 'ac' : null;
  const priceZone = target?.isAc === true ? 'ac' : target?.isAc === false ? 'non_ac' : null;
  const globalZoneCfg = restaurant?.settings?.zonePricing;

  const menuById = useMemo(() => {
    const mp = new Map();
    (menu || []).forEach((m) => { if (m?._id != null) mp.set(m._id, m); });
    return mp;
  }, [menu]);
  // Favorites/recents may arrive without priceVariants — resolve to the full menu item.
  // Declared above the upsell memo on purpose: that memo runs during this same
  // render and needs the channel, so leaving these further down would hit the
  // temporal dead zone.
  const serviceTypesOn = restaurant?.flags?.menuServiceTypes === true;
  const serviceChannel = channelFor({ isDelivery, isTakeaway });

  /** Can this id be offered right now — in stock AND sellable in this channel? */
  const suggestable = (id) => {
    const m = menuById.get(String(id));
    if (m?.isAvailable === false) return false;
    // Not in the loaded menu (out of service slot, or a pairing resolved
    // elsewhere): keep it, exactly as before. Refusing here would invent a
    // restriction we cannot actually prove, and silently thin the suggestions.
    if (!m) return true;
    return !serviceTypesOn || itemAllowedIn(m, serviceChannel);
  };

  const upsellSuggestions = useMemo(() => {
    if (!upsellEnabled) return [];
    const cartIds = new Set(cart.map((c) => String(c.menuItemId)));
    // Owner-curated links of in-cart items come FIRST (latest cart line first),
    // then the co-occurrence pairings fill the remaining slots.
    const curated = [];
    for (let i = cart.length - 1; i >= 0; i--) {
      const mi = menuById.get(String(cart[i].menuItemId));
      for (const id of mi?.upsellItemIds || []) {
        const sid = String(id);
        if (cartIds.has(sid) || curated.some((c) => String(c.menuItemId) === sid)) continue;
        // Was only an isAvailable check. A takeaway-only dish was therefore
        // suggested at a table with an Add button next to it — the one path
        // that reaches the cart without going through the filtered grid.
        if (!suggestable(sid)) continue;
        curated.push({ menuItemId: sid, curated: true });
      }
    }
    const auto = rawPairings.filter((s) =>
      !cartIds.has(String(s.menuItemId))
      && !curated.some((c) => String(c.menuItemId) === String(s.menuItemId))
      && suggestable(s.menuItemId));
    return [...curated, ...auto].slice(0, 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawPairings, cart, upsellEnabled, menuById, serviceTypesOn, serviceChannel]);

  const fullItem = (item) => (item?.priceVariants ? item : (item?._id != null && menuById.get(item._id)) || item);

  /**
   * Favourites, swapped for their real menu rows.
   *
   * /frequent-items returns a six-field projection — no serviceTypes, no
   * priceVariants, no isAvailable. Filtering those objects therefore did
   * nothing: a missing serviceTypes reads as "sellable in all three channels",
   * so a takeaway-only dish stayed on the Faves tab in Dine-in. The prices
   * shown were the base ones too, ignoring channel pricing.
   *
   * Resolving against the menu fixes both at once and cannot rot the next time
   * a field is added — which is exactly how this broke.
   */
  const favoritesFull = useMemo(
    () => (favorites || []).map((f) => (f?._id != null && menuById.get(f._id)) || f),
    [favorites, menuById],
  );

  /** Resolve zone price for one row (variant or item) using the new model. */
  const resolveNew = (row, m) =>
    resolveZonePrice(row, { zone: spotZone, mode: m.zonePricingMode, globalZoneCfg });

  /** The channel this order is being punched on — drives dine-in vs takeaway pricing.
      Delivery is packed like a takeaway, so it takes the takeaway price. */
  const orderChannel = (isTakeaway || isDelivery) ? 'takeaway' : 'dinein';
  // Distinct from orderChannel above: that one is two-valued and drives PRICE
  // (delivery folds into takeaway). This is three-valued and drives whether an
  // item may be sold at all.

  /** Zone-correct base price for an item (no offerPrice overlay). */
  const _zoneBase = (item) => {
    const m = fullItem(item);
    const pv = Array.isArray(m?.priceVariants) ? m.priceVariants : [];

    // Channel variants resolve from the order's own Dine-in/Takeaway toggle, like zone
    // variants resolve from the spot. Never picked by hand.
    const cp = channelPrice(m, orderChannel);
    if (cp != null) return cp;

    if (m?.zonePricingMode !== undefined) {
      // New model: resolveZonePrice — use first size variant for the card preview
      const isLegacyKeys = pv.some((v) => v?.key === 'ac' || v?.key === 'non_ac');
      const row = (pv.length > 0 && !isLegacyKeys) ? pv[0] : m;
      return resolveNew(row, m);
    }

    // Legacy key lookup
    if (!pv.length) return Number(m?.price) || 0;
    if (priceZone === 'ac') {
      const v = pv.find((x) => x?.key === 'ac');
      return v?.price != null ? Number(v.price) : Number(m?.price) || 0;
    }
    if (priceZone === 'non_ac') {
      const v = pv.find((x) => x?.key === 'non_ac' || x?.key === 'default');
      return v?.price != null ? Number(v.price) : Number(m?.price) || 0;
    }
    return Number(m?.price) || 0;
  };

  const effectivePrice = (item) => {
    const m = fullItem(item);
    const base = _zoneBase(item);
    // Apply offerPrice when it is set and strictly below the zone price
    const op = m?.offerPrice != null ? Number(m.offerPrice) : null;
    if (op != null && op < base) return op;
    return base;
  };

  /** Returns the zone/base price BEFORE the happy-hour override — for strikethrough display. */
  const baseDisplayPrice = (item) => _zoneBase(item);

  // Flipping Dine-in ⇄ Takeaway must carry the cart with it — that is the whole point of
  // the toggle. Only channel-priced lines move; sizes and add-ons are left alone.
  useEffect(() => {
    setCart((c) => {
      let changed = false;
      const next = c.map((line) => {
        const m = menuById.get(String(line.menuItemId));
        if (!m || !isChannelItem(m)) return line;
        const v = channelVariant(m, orderChannel);
        const price = effectivePrice(m);
        if (!v || (line.price === price && line.variantKey === v.key)) return line;
        changed = true;
        return { ...line, price, variantKey: v.key, variantLabel: v.label };
      });
      return changed ? next : c;
    });
    // effectivePrice is derived from orderChannel; re-running on the channel is what we want.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderChannel, menuById]);

  /** A takeaway-only dish in the cart pins the order to takeaway. */
  const lockedToTakeaway = cart.some((l) => menuById.get(String(l.menuItemId))?.takeawayOnly);

  /** What switching to takeaway would do to the lines already in the cart. */
  const repriceOnSwitch = (() => {
    let count = 0, before = 0, after = 0;
    for (const line of cart) {
      const m = menuById.get(String(line.menuItemId));
      if (!m || !isChannelItem(m)) continue;
      const next = channelPrice(m, 'takeaway');
      if (next == null) continue;
      if (next !== line.price) count += 1;
      before += line.price * line.quantity;
      after += next * line.quantity;
    }
    return { count, before, after };
  })();

  const zoneVariant = priceZone === 'ac' ? { key: 'ac', label: 'AC' }
    : priceZone === 'non_ac' ? { key: 'non_ac', label: 'Non-AC' }
    : null;

  /** Menu categories only (no 'favorites'/'all') — used by the left rail.
   *  Alphabetical unless the owner has arranged them (settings.categoryOrder). */
  const savedOrder = restaurant?.settings?.categoryOrder;
  const menuCategories = useMemo(
    () => orderCategories((menu || []).map((m) => m.category), savedOrder),
    [menu, savedOrder]
  );

  const categories = useMemo(
    () => ['favorites', 'all', ...menuCategories],
    [menuCategories]
  );

  // Category arrange mode (#12). Behind an explicit toggle: the rail scrolls
  // vertically and a drag is vertical too, so always-on dragging would reorder
  // the menu whenever a cashier scrolled it mid-service.
  const [arranging, setArranging] = useState(false);
  const refetchRestaurant = useRefetchRestaurant();
  const saveCategoryOrder = async (next) => {
    try {
      await axios.patch('/restaurants/me', { settings: { categoryOrder: next } });
      // The rail reads settings.categoryOrder off the shared restaurant, so it
      // must be refetched or the new arrangement snaps back until a reload.
      await refetchRestaurant();
      setArranging(false);
    } catch (_) {
      // Leave arrange mode open so the arrangement is not silently lost.
    }
  };

  const [shown, hiddenCount] = useMemo(() => {
    // Out-of-stock items stay visible (rendered disabled), not hidden. Items the
    // current channel cannot sell are removed — with the flag off, nothing is.
    const base = serviceTypesOn
      ? splitByChannel(menu || [], serviceChannel)
      : { shown: menu || [], hidden: [] };
    const pool = base.shown;
    // Favourites are a SEPARATE array — filtering only `menu` would leave a
    // hidden item reachable through the Favourites tab.
    const favs = serviceTypesOn
      ? splitByChannel(favoritesFull, serviceChannel).shown
      : favoritesFull;
    // Search overrides category
    if (q.trim()) {
      return [pool.filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase())), base.hidden.length];
    }
    if (cat === 'favorites') return [favs, base.hidden.length];
    if (cat === 'all') return [pool, base.hidden.length];
    return [pool.filter((m) => m.category === cat), base.hidden.length];
  }, [cat, q, menu, favoritesFull, serviceTypesOn, serviceChannel]);

  /**
   * Typing `open` opens the dialog — the gesture the owner asked for after seeing
   * it in Petpooja.
   *
   * Whole query only, never a substring: thirteen menu items platform-wide have
   * "open" in their name, and a cashier searching for one of those must still
   * find it. Jalaram has none, which is why it is safe to switch on there first.
   */
  useEffect(() => {
    if (!openItemsOn) return;
    if (q.trim().toLowerCase() !== 'open') return;
    setOpenItemName('');
    setOpenItemOpen(true);
    setQ('');
  }, [q, openItemsOn]);

  /* ── keyboard fast-keys (E4) ──────────────────────────── */
  useEffect(() => {
    // Disable on touch devices
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return;

    function handleKey(e) {
      // Ignore OS key auto-repeat (held key). Without this, holding Enter/1–9 fires
      // add()/punch() every ~200ms — offline that races setCart([]) and floods the
      // session with duplicate 1-item orders (see Spot-69 incident).
      if (e.repeat) return;
      // Ignore when an editable element is focused
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      // Always read from ref so we use the latest closures (fresh cart, customerName, etc.)
      const h = handlersRef.current;
      const { key } = e;

      // Digit 1–9: check fastKeys override first, else use visible-item index.
      // No-op when the deal-cards view is showing (items are not visible).
      if (/^[1-9]$/.test(key)) {
        if (h.view === 'offers' && !h.q.trim()) return;
        // Check if any fastKeys mapping resolves to this key
        const pinnedId = Object.entries(h.fastKeys).find(([, k]) => k === key)?.[0];
        if (pinnedId) {
          const item = [...h.menu, ...h.favorites].find((m) => m._id === pinnedId);
          if (item) {
            e.preventDefault();
            h.add(item);
          }
        } else {
          const idx = Number(key) - 1;
          const item = h.shown[idx];
          if (item) {
            e.preventDefault();
            h.add(item);
          }
        }
        return;
      }

      if (key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }

      const lower = key.toLowerCase();

      if (lower === 't' && h.fastOrderMode === 'both') {
        e.preventDefault();
        setIsTakeaway((v) => !v);
        return;
      }

      if (lower === 'h') {
        e.preventDefault();
        // Use functional setCart to read current cart, then call onHold
        setCart((currentCart) => {
          h.onHold?.(currentCart);
          return currentCart;
        });
        return;
      }

      if (key === 'Enter') {
        e.preventDefault();
        // punch() closes over latest cart/customerName/customerPhone/charges via ref
        h.punch();
        return;
      }

      if (key === 'Escape') {
        e.preventDefault();
        h.onBack?.();
        return;
      }
    }

    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
    // Intentionally empty deps: handler is stable; ref provides always-fresh values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── upsell fetch effect ──────────────────────────────── */
  useEffect(() => {
    if (!upsellEnabled || !restaurantId || !lastCartItemId) {
      setRawPairings([]);
      upsellTriggerRef.current = null; // reset so next add always re-fetches
      return;
    }
    // Skip if this item was the last trigger (only qty changed, not item)
    if (lastCartItemId === upsellTriggerRef.current) return;
    upsellTriggerRef.current = lastCartItemId;

    let cancelled = false;
    getUpsellPairings(restaurantId, lastCartItemId, upsellSurface)
      .then((data) => {
        if (cancelled) return;
        setRawPairings(Array.isArray(data) ? data : []);
      })
      .catch(() => { if (!cancelled) setRawPairings([]); });

    return () => { cancelled = true; };
  }, [lastCartItemId, upsellEnabled, restaurantId, upsellSurface]);

  /* ── upsell impression tracking ────────────────────────── */
  useEffect(() => {
    if (!upsellEnabled || !restaurantId || upsellSuggestions.length === 0) return;
    const key = upsellSuggestions.map((s) => s.menuItemId).join('|');
    if (key === impressionKeyRef.current) return; // deduplicate
    impressionKeyRef.current = key;
    upsellSuggestions.forEach((s) => {
      trackUpsell(restaurantId, {
        type: 'shown',
        triggerItemId: lastCartItemId,
        suggestedItemId: String(s.menuItemId),
        source: 'pairing',
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upsellSuggestions]);

  /* ── Sling coach bridge ────────────────────────────────── */
  // Publish the live cart-context to the floor bubble so Sling can coach the
  // operator ("iske saath X bech") instead of showing the generic floor signal.
  const setCoach = useSlingCoachStore((s) => s.setCoach);
  const clearCoach = useSlingCoachStore((s) => s.clearCoach);
  const registerAddHandler = useSlingCoachStore((s) => s.registerAddHandler);
  const clearAddHandler = useSlingCoachStore((s) => s.clearAddHandler);
  const registerSizeUpHandler = useSlingCoachStore((s) => s.registerSizeUpHandler);
  const clearSizeUpHandler = useSlingCoachStore((s) => s.clearSizeUpHandler);

  // Premiumize #1 — SIZE UP: a cart line has a bigger portion available → coach the upgrade.
  const sizeUp = useMemo(() => {
    for (const line of cart) {
      const m = menuById.get(String(line.menuItemId));
      const pv = Array.isArray(m?.priceVariants) ? m.priceVariants : [];
      if (pv.length < 2) continue;
      // skip AC/non-AC zone variants — those aren't a size-up
      if (m?.variantType === 'zone' || pv.every((v) => v.key === 'ac' || v.key === 'non_ac')) continue;
      const bigger = pv.filter((v) => v.price > line.price).sort((a, b) => a.price - b.price)[0];
      if (bigger) {
        return { menuItemId: String(line.menuItemId), name: m.name, toLabel: bigger.label,
                 variantKey: bigger.key, toPrice: bigger.price, delta: Math.round(bigger.price - line.price) };
      }
    }
    return null;
  }, [cart, menuById]);

  // Premiumize #2 — COMBO: the table is on/near an active combo → nudge to complete it and save.
  const comboNudge = useMemo(() => {
    const cartIds = new Set(cart.map((c) => String(c.menuItemId)));
    let best = null;
    for (const o of (offers || [])) {
      if (o?.type !== 'combo' || !Array.isArray(o.comboItems) || !o.comboItems.length) continue;
      const items = o.comboItems
        .map((ci) => ({ id: String(ci.itemId), qty: ci.qty || 1, m: menuById.get(String(ci.itemId)) }))
        .filter((x) => x.m);
      if (!items.length) continue;
      const inCart = items.filter((x) => cartIds.has(x.id));
      if (!inCart.length) continue;                         // only nudge once they've started the combo
      const total = items.reduce((s, x) => s + effectivePrice(x.m) * x.qty, 0);
      const savings = Math.round(Math.max(0, total - (o.comboPrice ?? total)));
      if (savings <= 0) continue;
      const missing = items.filter((x) => !cartIds.has(x.id)).map((x) => x.m.name);
      if (!best || missing.length < best._miss) {
        best = { name: o.name || o.label || 'Combo', savings, missing, _miss: missing.length };
      }
    }
    return best;
  }, [cart, offers, menuById]);

  // Wire the one-tap size-up: upgrade the matching cart line to the bigger variant.
  useEffect(() => {
    registerSizeUpHandler((sug) => {
      setCart((c) => {
        const i = c.findIndex((x) => String(x.menuItemId) === String(sug.menuItemId) && x.price < sug.toPrice);
        if (i < 0) return c;
        const n = [...c];
        n[i] = { ...n[i], variantKey: sug.variantKey, variantLabel: sug.toLabel, price: sug.toPrice };
        return n;
      });
      trackUpsell(restaurantId, { type: 'accepted', suggestedItemId: String(sug.menuItemId), source: 'sling_coach' });
    });
    return () => clearSizeUpHandler();
  }, [registerSizeUpHandler, clearSizeUpHandler, restaurantId]);

  // Running-order awareness: what's ALREADY on this spot's open session. A captain knows the
  // table — so Sling completes the WHOLE table's meal and never re-suggests what's already there.
  const [runningItems, setRunningItems] = useState([]); // [{ menuItemId, name }]
  const prevCartLen = useRef(0);
  const tableId = target?.tableId;
  const loadRunning = useCallback(async () => {
    if (!tableId) { setRunningItems((prev) => (prev.length ? [] : prev)); return; }
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/tables/${tableId}/bill`);
      const seen = new Set(); const items = [];
      for (const l of flattenBillOrders(data?.orders)) {
        const id = l.menuItemId ? String(l.menuItemId) : null;
        if (id && !seen.has(id)) { seen.add(id); items.push({ menuItemId: id, name: l.name }); }
      }
      // Idempotent: keep the SAME array ref when the id-set is unchanged (avoids re-render churn).
      setRunningItems((prev) => (prev.map((i) => i.menuItemId).join(',') === items.map((i) => i.menuItemId).join(',') ? prev : items));
    } catch { setRunningItems((prev) => (prev.length ? [] : prev)); }
  }, [restaurantId, tableId]);
  useEffect(() => { loadRunning(); }, [loadRunning]);
  // Re-read after a punch (cart drops to empty) so round 2 knows round 1.
  useEffect(() => {
    if (prevCartLen.current > 0 && cart.length === 0) loadRunning();
    prevCartLen.current = cart.length;
  }, [cart.length, loadRunning]);

  // Full table context = items being punched now ∪ what's already running on the spot.
  const sessionItems = useMemo(() => {
    const seen = new Set(); const out = [];
    for (const c of cart) {
      const id = String(c.menuItemId);
      if (!seen.has(id)) { seen.add(id); out.push({ menuItemId: id, name: c.name }); }
    }
    for (const r of runningItems) {
      if (!seen.has(r.menuItemId)) { seen.add(r.menuItemId); out.push(r); }
    }
    return out;
  }, [cart, runningItems]);
  // Stable key over the DISTINCT session items — refetch only when the set changes (not on qty).
  const cartIdKey = useMemo(
    () => sessionItems.map((s) => s.menuItemId).sort().join(','),
    [sessionItems]
  );
  // Human label for the whole table ("Paneer + Naan +2") — the coach seed.
  const cartLabel = useMemo(() => {
    const names = sessionItems.map((s) => s.name);
    if (names.length === 0) return null;
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} + ${names[1]}`;
    return `${names[0]} + ${names[1]} +${names.length - 2}`;
  }, [sessionItems]);

  // Basket-aware suggestions: pair against the WHOLE cart, boosting items that
  // complement more than one thing in it. Excludes anything already in the cart.
  const [basketSuggestions, setBasketSuggestions] = useState([]);
  // Only update when the suggestion set actually changed → no needless re-render.
  const setSuggIfChanged = useCallback((next) => {
    const sig = (a) => a.map((s) => `${s.menuItemId}:${s.name}:${s.price}`).join('|');
    setBasketSuggestions((prev) => (sig(prev) === sig(next) ? prev : next));
  }, []);
  useEffect(() => {
    if (!upsellEnabled || !restaurantId || !cartIdKey) { setSuggIfChanged([]); return; }
    const seedIds = cartIdKey.split(',');
    const cartSet = new Set(seedIds);
    let cancelled = false;
    (async () => {
      // 1. Buying pattern first: co-occurrence pairings merged across the whole basket.
      //    This is what customers ACTUALLY buy together — the candidate set, in priority order.
      const lists = await Promise.all(seedIds.slice(0, 6).map((id) => getUpsellPairings(restaurantId, id).catch(() => [])));
      if (cancelled) return;
      const scored = new Map();
      lists.forEach((list) => (Array.isArray(list) ? list : []).forEach((it, rank) => {
        const id = String(it.menuItemId);
        if (cartSet.has(id)) return;           // never suggest what's already in the cart
        const w = Math.max(1, 4 - rank);       // rank 0→4 … 3→1; sum across seeds = basket fit
        const cur = scored.get(id);
        if (cur) cur.score += w; else scored.set(id, { item: it, score: w });
      }));
      const candidates = Array.from(scored.values()).sort((a, b) => b.score - a.score).map((x) => x.item);
      const candidateIds = candidates.map((c) => String(c.menuItemId));

      // 2. Have the brain re-rank WITHIN those real matches by time / weather / margin.
      //    (candidateIds → brain never invents an item nobody pairs with the cart.)
      //    With no candidates (new venue), let the brain fall back to a context menu pick.
      try {
        const data = await fetchCartUpsell(restaurantId, seedIds, candidateIds.length ? candidateIds : null);
        const sugg = Array.isArray(data?.suggestions) ? data.suggestions : [];
        if (!cancelled && sugg.length) {
          setSuggIfChanged(sugg.map((s) => ({ menuItemId: s.id, name: s.name, price: s.price, reason: s.reason })));
          return;
        }
      } catch { /* brain unavailable — use the raw buying-pattern order */ }
      if (!cancelled) {
        setSuggIfChanged(candidates.slice(0, 2).map((c) => ({ menuItemId: c.menuItemId, name: c.name, price: c.price })));
      }
    })();
    return () => { cancelled = true; };
  }, [cartIdKey, upsellEnabled, restaurantId]);

  useEffect(() => {
    const premium = [];
    if (sizeUp) {
      premium.push({ kind: 'sizeup', menuItemId: sizeUp.menuItemId,
        name: `${sizeUp.name} → ${sizeUp.toLabel}`, price: sizeUp.delta, reason: 'bade size mein zyada value',
        variantKey: sizeUp.variantKey, toLabel: sizeUp.toLabel, toPrice: sizeUp.toPrice });
    }
    if (comboNudge) {
      premium.push({ kind: 'combo', price: comboNudge.savings,
        name: comboNudge.missing.length ? `${comboNudge.missing[0]} add → ${comboNudge.name}` : `${comboNudge.name} bana do`,
        reason: comboNudge.missing.length ? 'combo complete karo' : 'combo bana do' });
    }
    const adds = basketSuggestions.map((s) => ({ kind: 'add', menuItemId: s.menuItemId, name: s.name, price: s.price, reason: s.reason }));
    const suggestions = [...premium, ...adds].slice(0, 3);
    if (suggestions.length === 0 || !cartLabel) {
      setCoach(null);
      return;
    }
    setCoach({ seedName: cartLabel, suggestions });
  }, [sizeUp, comboNudge, basketSuggestions, cartLabel, setCoach]);
  // One-tap action: tapping a coach suggestion in the bubble drops it into the cart.
  // Stable handler reads the latest closures via handlersRef; conversions are tagged
  // `sling_coach` so the ROI receipt can credit Sling for the upsell.
  useEffect(() => {
    registerAddHandler((s) => {
      const h = handlersRef.current;
      const menuItem = h.menuById?.get(String(s.menuItemId));
      h.rawAdd?.(menuItem || { _id: s.menuItemId, name: s.name, price: s.price });
      trackUpsell(h.restaurantId, {
        type: 'accepted',
        triggerItemId: h.lastCartItemId,
        suggestedItemId: String(s.menuItemId),
        source: 'sling_coach',
      });
    });
    return () => clearAddHandler();
  }, [registerAddHandler, clearAddHandler]);
  // Clear when the operator leaves the take-order screen.
  useEffect(() => () => clearCoach(), [clearCoach]);

  /* ── Sling voice (floor ears) — the same hat as the bubble ─────────── */
  const posVoiceEnabled = voiceAgentOn(restaurant);
  const awaitingPunchRef = useRef(false);
  const awaitingSettleRef = useRef(null);   // null | { step, method?, tries }
  const awaitingCancelRef = useRef(false);  // armed full-order cancel confirm
  const voiceItemPhraseRef = useRef('');
  const pendingVariantRef = useRef(null); // { item, qty, armedAt } — voice asked "kaunsa variant?"
  const pendingAddonRef = useRef(null);   // { lineId, item, armedAt } — voice asked "add-on?"

  const speak = useCallback((text) => {
    // One Sling mouth — shared channel queues lines instead of talking over the
    // bubble's coach speech, and lets the mic drop its own echo.
    speakText(restaurantId, text);
  }, [restaurantId]);

  const logVoiceCorrection = useCallback((transcript, itemPhrase, chosenItemId) => {
    axios.post(`/restaurants/${restaurantId}/pos/voice/correction`, { transcript, itemPhrase, chosenItemId }).catch(() => {});
  }, [restaurantId]);

  // Stable dispatcher — reads FRESH closures via handlersRef (same pattern as fast keys).
  const handleVoiceAction = useCallback(({ action, transcript, kind }) => {
    const h = handlersRef.current;
    // Armed punch confirm: the next utterance is a yes/no, not a command.
    if (awaitingPunchRef.current) {
      if (isAffirmative(transcript, CONFIRM_PUNCH)) { awaitingPunchRef.current = false; h.punch?.(); return; }
      if (isNegative(transcript)) { awaitingPunchRef.current = false; speak('Theek hai, cancel'); return; }
      return;
    }
    // Armed settle: the next utterances drive method → confirm → payAndPunch.
    if (awaitingSettleRef.current) {
      const r = settleTurn(awaitingSettleRef.current, transcript, { total: h.total });
      awaitingSettleRef.current = r.state;
      if (r.settle) h.payAndPunch?.(r.settle, null, {});
      if (r.openSheet) h.openSettle?.();
      speak(r.say);
      return;
    }
    // Armed full-order cancel confirm.
    if (awaitingCancelRef.current) {
      if (isAffirmative(transcript)) {
        awaitingCancelRef.current = false;
        h.setCart?.([]); h.setCharges?.([]); h.setSelectedOfferId?.(null);
        playEarcon(660);
        speak('Order cancel kar diya');
        return;
      }
      if (isNegative(transcript)) { awaitingCancelRef.current = false; speak('Theek hai'); return; }
      return;
    }
    // Voice-opened picker: the next utterance answers "kaunsa variant?".
    const pv = pendingVariantRef.current;
    if (pv && Date.now() - pv.armedAt < 25000) {
      if (isNegative(transcript)) { pendingVariantRef.current = null; h.setPickerItem?.(null); speak('Theek hai, cancel'); return; }
      const match = variantFromSpeech(pv.item, transcript);
      if (!match) {
        const labels = (pv.item.priceVariants || []).map((v) => v.label).filter(Boolean).join(' ya ');
        // Asking BACK ("kaun se variant hai?") is a question — answer it, keep the
        // conversation open, and don't count it as a failed answer.
        if (isVariantQuestion(transcript)) {
          pv.armedAt = Date.now();
          speak(`${pv.item.name} mein ${labels} hai — kaunsa?`);
          return;
        }
        pv.tries = (pv.tries || 0) + 1;
        speak(pv.tries >= 2 ? `Screen pe tap karo — ya boliye: ${labels}` : `${labels} — kaunsa?`);
        return;
      }
      const qty = pv.qty || 1;
      const line = {
        lineId: `voice-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        menuItemId: pv.item._id, name: pv.item.name, price: match.price, quantity: qty,
        variantKey: match.key, variantLabel: match.label,
      };
      h.addPickedLine?.(line);
      h.setPickerItem?.(null);
      pendingVariantRef.current = null;
      const optNames = (pv.item.modifierGroups || []).flatMap((g) => (g.options || []).map((o) => o.label).filter(Boolean));
      if (optNames.length) {
        pendingAddonRef.current = { lineId: line.lineId, item: pv.item, armedAt: Date.now() };
        speak(`${pv.item.name} ${match.label} add kiya. Add-on chahiye? ${optNames.slice(0, 4).join(', ')}?`);
      } else {
        speak(`${qty > 1 ? qty + ' ' : ''}${pv.item.name} ${match.label} add kiya`);
      }
      return;
    }
    if (pv) pendingVariantRef.current = null; // expired — fall through to normal handling

    // Add-on answer for the just-added line.
    const pa = pendingAddonRef.current;
    if (pa && Date.now() - pa.armedAt < 25000) {
      pendingAddonRef.current = null;
      if (!isNegative(transcript) && !/\b(bas|nahi|nothing|skip)\b/i.test(transcript)) {
        const said = normSpeech(transcript);
        let found = null;
        for (const g of (pa.item.modifierGroups || [])) {
          for (const o of (g.options || [])) {
            const l = normSpeech(o.label || '');
            if (l && (said.includes(l) || l.split(' ').some((t) => t.length >= 3 && said.includes(t)))) { found = { g, o }; break; }
          }
          if (found) break;
        }
        if (found) {
          h.addModifierToLine?.(pa.lineId, {
            modifierGroupId: found.g.id, optionId: found.o.id,
            label: found.o.label || '', priceAdjust: Number(found.o.priceAdjust) || 0,
          });
          playEarcon();
          speak(`${found.o.label} add kiya`);
          return;
        }
        speak('Add-on samajh nahi aaya — screen pe select karo');
        return;
      }
      speak('Theek hai');
      return;
    }
    if (pa) pendingAddonRef.current = null;

    // Upsell loop: a bare "haan" right after Chotu offered a suggestion accepts THAT
    // suggestion — sizeup goes through sizeUpHandler, adds through addHandler; combo
    // needs taps. Not logged as a voice correction: "haan" is not a name for the dish,
    // and two of those would teach the store it is one.
    const store = useSlingCoachStore.getState();
    const sug = suggestionToAccept({ coach: store.coach, askedKey: store.askedKey, askedAt: store.askedAt, transcript });
    if (sug) {
      store.clearAsked();
      if (sug.kind === 'sizeup') store.sizeUpHandler?.(sug);
      else store.addHandler?.(sug);
      playEarcon();
      speak(sug.kind === 'sizeup' ? 'Size badha diya' : `${sug.name} add kiya`);
      return;
    }
    if (kind === 'question') { speak(ASK_ELSEWHERE); return; }
    if (!action) return;
    switch (action.action) {
      case 'add_line': {
        const m = h.menuById?.get(String(action.itemId));
        if (!m) { speak('Samajh nahi aaya, dubara boliye'); break; }
        const qty = action.qty || 1;
        // "omelette HALF kar do" — variant named up front → add directly, no question.
        if (action.variantHint) {
          const direct = variantFromSpeech(m, action.variantHint);
          if (direct) {
            h.addPickedLine?.({
              lineId: `voice-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
              menuItemId: m._id, name: m.name, price: direct.price, quantity: qty,
              variantKey: direct.key, variantLabel: direct.label,
            });
            playEarcon();
            speak('Added');
            break;
          }
        }
        if (h.needsPicker?.(m)) {
          voiceItemPhraseRef.current = transcript;
          h.add?.(m); // opens the picker on screen (visual confirm)
          const labels = (m.priceVariants || []).map((v) => v.label).filter(Boolean);
          if (labels.length > 1) {
            pendingVariantRef.current = { item: m, qty, armedAt: Date.now() };
            speak(`${m.name}: ${labels.join(' ya ')} — kaunsa?`);
          } else {
            speak(`${m.name} — screen pe select karo`);
          }
        } else {
          for (let i = 0; i < qty; i++) h.rawAdd?.(m);
          playEarcon();
          speak('Added');
        }
        break;
      }
      case 'add_multi': {
        const added = []; const ask = []; const missed = [];
        for (const ln of (action.lines || [])) {
          if (ln.clarify || !ln.itemId) { if (ln.phrase) missed.push(ln.phrase); continue; }
          const m = h.menuById?.get(String(ln.itemId));
          if (!m) { missed.push(ln.name || ''); continue; }
          const q = ln.qty || 1;
          if (ln.variantHint) {
            const direct = variantFromSpeech(m, ln.variantHint);
            if (direct) {
              h.addPickedLine?.({
                lineId: `voice-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
                menuItemId: m._id, name: m.name, price: direct.price, quantity: q,
                variantKey: direct.key, variantLabel: direct.label,
              });
              added.push(`${q > 1 ? q + ' ' : ''}${m.name} ${direct.label}`);
              continue;
            }
          }
          if (h.needsPicker?.(m)) { ask.push({ m, q }); continue; }
          for (let i = 0; i < q; i++) h.rawAdd?.(m);
          added.push(`${q > 1 ? q + ' ' : ''}${m.name}`);
        }
        if (added.length) {
        playEarcon();
        speak('Added');
        }
        const parts = [];
        if (ask.length === 1) {
          // ONE open variant question → arm the conversational picker, same as a
          // single add ("eggs benedict" then "kaun se variant hai?" now converses).
          const { m, q } = ask[0];
          const labels = (m.priceVariants || []).map((v) => v.label).filter(Boolean);
          voiceItemPhraseRef.current = transcript;
          h.add?.(m); // opens the picker on screen (visual confirm)
          if (labels.length > 1) {
            pendingVariantRef.current = { item: m, qty: q, armedAt: Date.now() };
            parts.push(`${m.name}: ${labels.join(' ya ')} — kaunsa?`);
          } else {
            parts.push(`${m.name} — screen pe select karo`);
          }
        } else if (ask.length) {
          parts.push(`${ask.map((x) => x.m.name).join(', ')} ke liye variant alag se bolo`);
        }
        const realMissed = missed.filter(Boolean);
        if (realMissed.length) parts.push(`${realMissed.join(', ')} samajh nahi aaya`);
        speak(parts.join('. ') || 'Samajh nahi aaya, dubara boliye');
        break;
      }
      case 'remove_line': {
        const line = action.target === 'last'
          ? h.cart?.[h.cart.length - 1]
          : h.cart?.find((c) => String(c.menuItemId) === String(action.itemId));
        if (!line) { speak(action.target === 'last' ? 'Cart khaali hai' : `${action.resolvedName || 'Ye item'} cart mein nahi hai`); break; }
        // Remove-N: "do cappuccino nikaal do" decrements; without a smaller qty, drop the line.
        const rq = Number(action.qty) || 0;
        if (rq > 0 && rq < line.quantity) {
          h.setLineQty?.(line, line.quantity - rq);
          playEarcon(660);
          speak(`${rq} ${line.name} hata diya`);
        } else {
          h.removeLine?.(line.menuItemId);
          playEarcon(660);
          speak(`${line.name} hata diya`);
        }
        break;
      }
      case 'set_qty': {
        if (!h.cart?.length) { speak('Cart khaali hai'); break; }
        const qty = action.qty || 1;
        const line = action.target === 'last'
          ? h.cart[h.cart.length - 1]
          : h.cart.find((c) => String(c.menuItemId) === String(action.itemId));
        if (line) {
          h.setLineQty?.(line, qty);
          playEarcon();
          speak(`${line.name} ${qty} kar diya`);
          break;
        }
        // Not in cart → "set to N" means add N (only for a no-picker item).
        const m = action.itemId && h.menuById?.get(String(action.itemId));
        if (m && !h.needsPicker?.(m)) {
          for (let i = 0; i < qty; i++) h.rawAdd?.(m);
          playEarcon();
          speak('Added');
        } else {
          speak(`${action.resolvedName || 'Woh item'} cart mein nahi hai`);
        }
        break;
      }
      // C9 refusal (server-decided): a redirect, never an answer.
      case 'speak':
        speak(action.text || '');
        break;
      case 'speak_variants':
        speak((action.labels || []).length
          ? `${action.name} mein ${action.labels.join(' ya ')} hai`
          : `${action.name} mein koi variant nahi hai`);
        break;
      case 'speak_category':
        speak(`${action.category} mein hai: ${(action.items || []).join(', ')}`);
        break;
      case 'set_mode':
        if (action.mode === 'takeaway') { h.setIsDelivery?.(false); h.setIsTakeaway?.(true); playEarcon(); speak('Takeaway kar diya'); }
        else if (action.mode === 'delivery') { h.setIsTakeaway?.(false); h.setIsDelivery?.(true); h.setShowDeliveryModal?.(true); speak('Delivery — address screen pe bharo'); }
        else { h.setIsTakeaway?.(false); h.setIsDelivery?.(false); playEarcon(); speak('Dine in kar diya'); }
        break;
      case 'hold_order':
        if (!h.cart?.length) { speak('Cart khaali hai'); break; }
        h.hold?.();
        playEarcon();
        speak('Order hold pe rakh diya');
        break;
      case 'set_customer': {
        const bits = [];
        if (action.name) { h.setCustomerName?.(action.name); bits.push(`naam ${action.name}`); }
        if (action.phone) { h.setCustomerPhone?.(action.phone); bits.push('number'); }
        if (bits.length) { playEarcon(); speak(`Customer ${bits.join(' aur ')} save kiya`); }
        else speak('Customer detail samajh nahi aaya');
        break;
      }
      case 'open_table':
      case 'open_counter':
        speak('Pehle ye order poora karo ya hold karo');
        break;
      case 'clarify':
        speak(action.text || ((action.candidates || []).length
          ? (action.candidates || []).slice(0, 3).map((c) => c.name).join(' ya ') + '?'
          : 'Samajh nahi aaya, dubara boliye'));
        break;
      case 'speak_total':
        speak(`Total ${Math.round(h.total || 0)} rupees`);
        break;
      case 'speak_order':
        speak(h.cart?.length ? h.cart.map((c) => `${c.quantity} ${c.name}`).join(', ') : 'Order khaali hai');
        break;
      case 'punch': {
        if (!h.cart?.length) { speak('Cart khaali hai'); break; }
        awaitingPunchRef.current = true;
        const n = h.cart.reduce((sum, c) => sum + c.quantity, 0);
        speak(`${n} item hain. Punch kar doon? Haan ya na boliye`);
        break;
      }
      case 'print':
      case 'confirm_settle': {
        if (!h.isCounter) { speak('Table pe screen se settle karo'); break; }
        if (!h.cart?.length) { speak('Cart khaali hai'); break; }
        const r = settleTurn(null, transcript, { total: h.total, methodFromAction: action.method });
        awaitingSettleRef.current = r.state;
        speak(r.say);
        break;
      }
      case 'cancel_order': {
        if (cancelNamesOtherTable(action, h.tableNumber)) {
          speak(`Yeh table ${action.table} nahi hai. Kuch cancel nahi kiya.`);
          break;
        }
        if (!h.cart?.length) { speak('Cart pehle se khaali hai'); break; }
        awaitingCancelRef.current = true;
        speak('Poora order cancel kar doon? Haan ya na');
        break;
      }
      case 'apply_offer': {
        const res = resolveOfferFromSpeech(h.offers, action.phrase);
        if (res.offer) {
          h.setSelectedOfferId?.(res.offer._id);
          playEarcon();
          speak(`${res.offer.name || res.offer.label || 'Offer'} laga diya`);
        } else if (res.ambiguous) {
          speak(`${res.candidates.map((o) => o.name || o.label).slice(0, 3).join(' ya ')} — kaunsa?`);
        } else {
          const names = (res.offers || []).map((o) => o.name || o.label).filter(Boolean).slice(0, 4);
          speak(names.length ? `Offers: ${names.join(', ')}` : 'Koi offer nahi hai');
        }
        break;
      }
      case 'add_note': {
        if (!h.cart?.length) { speak('Cart khaali hai'); break; }
        const line = (action.itemPhrase && resolveCartLineByPhrase(h.cart, action.itemPhrase)) || h.cart[h.cart.length - 1];
        if (!line) { speak('Woh item cart mein nahi hai'); break; }
        h.setLineNote?.(line, action.note || '');
        playEarcon();
        speak(`${line.name} pe note: ${action.note || ''}`);
        break;
      }
      case 'wake_only':
        // Bare "chotu" — acknowledge, the attention window is now open.
        playEarcon(880, 120);
        speak('Haan boliye');
        break;
      default:
        break;
    }
  }, [speak]);

  const {
    voiceOn: slingVoiceOn, muted: slingVoiceMuted, awake: slingAwake, lastHeard: slingLastHeard,
    toggleMute: toggleSlingVoice, start: startSlingVoice,
  } = useSlingPosVoice({
    restaurantId,
    enabled: !!posVoiceEnabled,
    onAction: handleVoiceAction,
    ...(serverDraftOn(restaurant) ? { postUtterance: postTurn } : {}),
    autoStart: !!voiceAutoStart, // grid mic hands the session over ("table 4 ka order le")
    createWakeEngine: wakeEngineFor(resolveWakeConfig(restaurant, import.meta.env)),
  });

  // Compound handoff: "table 4 pe do cappuccino add kar do" opened this screen with
  // the order half pre-resolved — dispatch it once, after handlersRef is populated.
  const voiceInitialDoneRef = useRef(false);

  // Receive voice actions sent by the native Android Chotu service.
  useEffect(() => {
    const onChotuAction = (event) => {
      const detail = event?.detail;
      if (!detail?.action) return;
      handleVoiceAction({
        action: detail.action,
        transcript: detail.transcript || '',
      });
    };

    window.addEventListener('chotu:action', onChotuAction);
    return () => window.removeEventListener('chotu:action', onChotuAction);
  }, [handleVoiceAction]);
  useEffect(() => {
    if (!voiceInitialAction || voiceInitialDoneRef.current) return;
    voiceInitialDoneRef.current = true;
    handleVoiceAction({ action: voiceInitialAction, transcript: '' });
    onVoiceInitialDone?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceInitialAction]);

  /* ── cart helpers ──────────────────────────────────────── */
  // Aggregate quantity across all cart lines (simple + picker) for the same item
  const qtyOf = (id) => cart.filter((c) => c.menuItemId === id).reduce((s, c) => s + c.quantity, 0);

  const add = (item) =>
    setCart((c) => {
      const m = fullItem(item);
      const i = c.findIndex((x) => x.menuItemId === m._id);
      if (i >= 0) {
        const n = [...c];
        n[i] = { ...n[i], quantity: n[i].quantity + 1 };
        return n;
      }
      const pv = Array.isArray(m?.priceVariants) ? m.priceVariants : [];
      const v = channelVariant(m, orderChannel) || (priceZone && pv.length ? zoneVariant : null);
      return [...c, {
        menuItemId: m._id,
        name: m.name,
        price: effectivePrice(m),
        quantity: 1,
        ...(v ? { variantKey: v.key, variantLabel: v.label } : {}),
        ...(m.taxExempt ? { taxExempt: true } : {}),
      }];
    });

  const dec = (id) =>
    setCart((c) =>
      c.flatMap((x) =>
        x.menuItemId === id
          ? x.quantity > 1
            ? [{ ...x, quantity: x.quantity - 1 }]
            : []
          : [x]
      )
    );

  /** Increment a picker line by its unique lineId. */
  const incByLineId = (lineId) =>
    setCart((c) => c.map((x) => x.lineId === lineId ? { ...x, quantity: x.quantity + 1 } : x));

  /** Decrement/remove a picker line by its unique lineId. */
  const decByLineId = (lineId) =>
    setCart((c) =>
      c.flatMap((x) =>
        x.lineId === lineId
          ? x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : []
          : [x]
      )
    );

  /**
   * Ring something the menu does not have. Gets a lineId like a picker line so
   * lineKey, inc/dec and the note all work on it unchanged; two "Wafer" lines at
   * different prices stay separate rather than merging.
   */
  const addOpenItem = () => {
    const name = openItemName.trim();
    const price = Number(openItemPrice);
    const qty = Math.max(1, Math.min(99, Number(openItemQty) || 1));
    if (!name || !Number.isFinite(price) || price <= 0) return;
    setCart((c) => [...c, {
      lineId: `open-${Date.now()}-${c.length}`,
      menuItemId: null,
      isOpenItem: true,
      name,
      price,
      quantity: qty,
    }]);
    setOpenItemName(''); setOpenItemPrice(''); setOpenItemQty('1');
    setOpenItemOpen(false);
    setQ('');
  };

  /** Stable key for a cart line (picker lines have lineId, quick-add lines key off menuItemId). */
  const lineKey = (c) => c.lineId ?? c.menuItemId;
  /** Set/clear the per-item kitchen note (instructions) on a cart line. */
  const setLineNote = (c, text) =>
    setCart((cart) => cart.map((x) => (lineKey(x) === lineKey(c) ? { ...x, instructions: text } : x)));

  /** Set a cart line's quantity absolutely (voice: "quantity 3 kar do" / remove-N). qty<=0 drops it. */
  const setLineQty = (c, qty) =>
    setCart((cart) => cart.flatMap((x) => (lineKey(x) === lineKey(c) ? (qty >= 1 ? [{ ...x, quantity: qty }] : []) : [x])));

  /**
   * isZoneMenuItem — true when the item's variants are AC/non-AC zone-based.
   * Handles both items with an explicit `variantType: 'zone'` and legacy items
   * whose priceVariants use ac/non_ac keys without the field set.
   * Mirrors the effectivePrice() zone-detection convention.
   * (Pure logic lives in utils/menuItemPicker.js — shared with SuperFlashHome.)
   */
  const isZoneMenuItem = (item) => isZoneMenuItemBase(fullItem(item));

  /**
   * needsPicker — true when the item requires variant or modifier selection:
   *   • non-zone priceVariants.length > 1  (portion/serving/custom picker)
   *   • any modifierGroups present          (add-on picker)
   * Zone variants (AC/non-AC) are auto-picked from spot.isAc — no picker shown.
   * (Pure logic lives in utils/menuItemPicker.js — shared with SuperFlashHome.)
   */
  const needsPicker = (item) => needsPickerBase(fullItem(item), isChannelItem, { upsell: upsellEnabled });

  /** True only when the item has a real size or add-on group (needsPicker minus the
      upsell-only case). Drives the on-card control: options → qty badge (tap re-opens
      the picker); no options → inline − n + stepper.
      (Pure logic lives in utils/menuItemPicker.js — shared with SuperFlashHome.) */
  const hasOptions = (item) => hasOptionsBase(fullItem(item));

  /** Voice add-on: append a modifier to an existing cart line (mirrors ItemPickerSheet). */
  const addModifierToLine = (lineId, mod) =>
    setCart((c) => c.map((x) => x.lineId === lineId
      ? { ...x,
          selectedModifiers: [...(x.selectedModifiers || []), mod],
          modifierTotal: (Number(x.modifierTotal) || 0) + mod.priceAdjust }
      : x));

  /** Remove every cart line for a menu item (voice: "<item> nikaal do"). */
  const removeLine = (menuItemId) =>
    setCart((c) => c.filter((x) => String(x.menuItemId) !== String(menuItemId)));

  /** Push a picker line (no merge — each Add from picker is its own line). */
  const addPickedLine = (line) => {
    setCart((c) => [...c, line]);
    // Voice opened this picker → log the pick as a correction + confirm with a blip.
    if (voiceItemPhraseRef.current) {
      logVoiceCorrection(voiceItemPhraseRef.current, '', line.menuItemId);
      playEarcon();
      voiceItemPhraseRef.current = '';
    }
  };

  /** Add owner-curated upsell picks as their OWN lines (tagged source:'upsell').
      A repeat pick of the same item bumps the existing upsell line instead. */
  const addUpsellPicks = (picks) => {
    if (!picks?.length) return;
    setCart((prev) => {
      let next = [...prev];
      for (const u of picks) {
        const i = next.findIndex((l) => String(l.menuItemId) === String(u._id) && l.source === 'upsell');
        if (i >= 0) next[i] = { ...next[i], quantity: next[i].quantity + 1 };
        else next.push({ lineId: `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, menuItemId: u._id, name: u.name, price: u.price, quantity: 1, source: 'upsell' });
      }
      return next;
    });
  };

  /**
   * Route item tap: open picker when needed, otherwise direct-add (merge by menuItemId).
   * Zone items with no modifiers bypass the picker and use the existing zone auto-add.
   * Combo offer items are added via the direct `add()` call (not through here).
   */
  const handleItemTap = (item) => {
    if (item?.isAvailable === false) return; // out of stock — visible but not orderable
    const m = fullItem(item);
    // A takeaway-only dish cannot be sold to a table. Confirm the channel switch first,
    // because it also reprices everything already in the cart.
    // With serviceTypes on, a takeaway-only dish is not in the grid to tap at
    // all. With the flag off we keep the original behaviour exactly — confirm
    // the channel switch, because it reprices everything already in the cart.
    if (!serviceTypesOn && m?.takeawayOnly && orderChannel !== 'takeaway') {
      setPendingTakeawayItem(m);
      return;
    }
    if (needsPicker(m)) {
      setPickerItem(m);
    } else {
      add(item);
    }
  };

  /* ── charge helpers ────────────────────────────────────── */
  // Per-unit cost includes modifier add-ons chosen in the picker
  const itemsTotal = cart.reduce((s, c) => s + (c.price + (c.modifierTotal || 0)) * c.quantity, 0);
  // Mineral water (menu-item taxExempt) and any open item — the server prices
  // both the same way (buildOrderItems stamps isOpenItem lines exempt outright).
  const exemptItemsTotal = cart.reduce(
    (s, c) => ((c.taxExempt || c.isOpenItem) ? s + (c.price + (c.modifierTotal || 0)) * c.quantity : s), 0);
  const chargesTotal = charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const total = itemsTotal + chargesTotal;

  // Evaluated offers for the current cart (pure, no side effects)
  const evaluatedOffers = useMemo(
    () =>
      (offers?.length
        ? evaluateOffers(
            offers,
            // Include add-on total in the per-unit price so scoped-offer preview
            // computes applicableSubtotal correctly. PUNCH payload still sends bare
            // variant price; only this preview map is add-on-inclusive.
            cart.map((c) => ({ menuItemId: c.menuItemId, price: c.price + (c.modifierTotal || 0), quantity: c.quantity })),
            itemsTotal
          )
        : []),
    [offers, cart, itemsTotal]
  );

  // Deal cards: active offers that are NOT price_override (those already show on item cards).
  // price_override offers surface as the dropped price / strikethrough on each item card,
  // so they must not be duplicated here.
  const dealCardOffers = useMemo(
    () => evaluatedOffers.filter((r) => r.active && r.type !== 'price_override'),
    [evaluatedOffers]
  );
  // Count for the rail badge (only non-price_override active offers).
  const liveOfferCount = dealCardOffers.length;

  // Guard: if all offers become inactive while the offers view is open, snap back to items.
  useEffect(() => {
    if (liveOfferCount === 0 && view === 'offers') setView('items');
  }, [liveOfferCount, view]);

  // The currently-selected offer row (for cart hint display)
  const selectedOfferRow = selectedOfferId
    ? evaluatedOffers.find((r) => r.offerId === selectedOfferId) || null
    : null;
  // Net total shown in the cart footer = gross minus the selected offer's discount.
  // (The gross `total` is still passed to SettleSheet, which re-applies the offer itself.)
  const offerDiscount = selectedOfferRow?.discountPreview || 0;

  // Auto-combos: preview mirror of the server (resolveOrderCombos). Every live
  // combo whose items are in the cart applies automatically and stacks — the
  // operator no longer "selects" a combo. Excludes any combo sitting in the
  // manual offer slot (parity with the server's excludeOfferId).
  const autoCombo = useMemo(() => {
    const activeComboIds = new Set(
      evaluatedOffers.filter((r) => r.type === 'combo' && r.active).map((r) => String(r.offerId)));
    const comboOffers = (offers || []).filter(
      (o) => o.type === 'combo'
        && activeComboIds.has(String(o._id))
        && String(o._id) !== String(selectedOfferId || ''));
    return resolveAutoCombos(
      comboOffers,
      cart.map((c) => ({ menuItemId: c.menuItemId, price: c.price, quantity: c.quantity })));
  }, [offers, evaluatedOffers, cart, selectedOfferId]);
  const comboDiscount = autoCombo.totalDiscount || 0;

  // BUG-025: one validated fee for the total, the GST base and the punch.
  const feeCheck = parseDeliveryFee(deliveryFee);
  const netTotal = Math.max(0, total - offerDiscount - comboDiscount) + (isDelivery ? feeCheck.fee : 0);
  // The punch stores a GST-inclusive total, so the cart has to quote one. Mirrors the
  // server: tax on (items − discounts + charges), nearest-rupee round, delivery on top.
  const cartGst = gstOnBase({
    subtotal: itemsTotal,
    exemptSubtotal: exemptItemsTotal,
    discount: offerDiscount + comboDiscount,
    chargesTotal,
    deliveryCharge: isDelivery ? feeCheck.fee : 0,
    gstRatePercent: restaurant?.settings?.gstRatePercent,
  });
  const payableTotal = cartGst ? cartGst.grandTotal : netTotal;

  function addPresetCharge(p) {
    const amount =
      p.type === 'percent' ? Math.round(itemsTotal * p.value) / 100 : p.value;
    setCharges((c) => [...c, { name: p.name, amount }]);
    setShowChargePanel(false);
  }

  function addAdHocCharge() {
    const name = adHocName.trim();
    const amount = Number(adHocAmount);
    if (!name || !amount) return;
    setCharges((c) => [...c, { name, amount }]);
    setAdHocName('');
    setAdHocAmount('');
    setShowChargePanel(false);
  }

  function removeCharge(idx) {
    setCharges((c) => c.filter((_, i) => i !== idx));
  }

  /* ── actions ───────────────────────────────────────────── */

  /**
   * Core punch — accepts optional payment fields (counter only) and skipKot.
   *   paymentFields : { paymentMethod } | { paymentSplits } | {}  (pay later → empty)
   *   manualDiscount: discount preset | null
   */
  async function punchWithPayload({ paymentFields = {}, manualDiscount = null, overrideOfferId = null, internal = null } = {}) {
    if (placingRef.current || placing || cart.length === 0) return;
    if (isDelivery && feeCheck.error) { alert(feeCheck.error); return; }
    // Validate captured contact when present (format must be a real mobile / name).
    // Bogus/internal punches never capture a customer — skip the gate entirely.
    if (captureCustomer && !internal) {
      if (customerPhone.trim() && !isValidPhone(customerPhone)) {
        alert('Enter a valid 10-digit mobile number, or clear the phone field.');
        return;
      }
      if (customerName.trim() && !isValidCustomerName(customerName)) {
        alert('Enter a valid customer name, or clear the name field.');
        return;
      }
    }
    if (isDelivery && !internal) {
      if (!delivery.address.trim() || !/^\d{6}$/.test(delivery.pinCode.trim())) { setShowDeliveryModal(true); return; }
      if (delivery.phone.trim() && !isValidPhone(delivery.phone)) { setShowDeliveryModal(true); return; }
    }
    placingRef.current = true;
    setPlacing(true);
    try {
      const payload = {
        items: cart.map((c) => ({
          // An open line carries no menuItemId; name + price + the flag ARE the
          // line. The server refuses the shape unless the outlet has openItems on
          // and the punching role is allowed.
          ...(c.isOpenItem ? { isOpenItem: true, name: c.name } : { menuItemId: c.menuItemId }),
          quantity: c.quantity,
          // Server contract: send variant price ONLY (not modifier-inclusive).
          // Server re-resolves selectedModifiers and adds modifier total itself.
          price: c.price,
          ...(c.source ? { source: c.source } : {}),
          ...(c.instructions?.trim() ? { instructions: c.instructions.trim().slice(0, 140) } : {}),
          ...(c.variantKey ? { variantKey: c.variantKey, variantLabel: c.variantLabel } : {}),
          // Strip display-only fields (label, priceAdjust) — server resolves them
          ...(c.selectedModifiers?.length
            ? {
                selectedModifiers: c.selectedModifiers.map((m) => ({
                  modifierGroupId: m.modifierGroupId,
                  optionId: m.optionId,
                })),
              }
            : {}),
        })),
      };
      // A Takeaway order is never tied to a spot — even if a spot was tapped, the
      // "Takeaway" toggle routes it to counter/takeaway (else it saves as dine-in
      // and shows under Dine-in in the Orders page).
      // Flash POS add-round mode: this cart joins an EXISTING open token rather
      // than creating a new order — same items contract, different endpoint. No
      // payment fields: money is only ever taken from the tab.
      if (target.continueOrderId) {
        const { data } = await axios.post(
          `/restaurants/${restaurantId}/orders/${target.continueOrderId}/round`,
          {
            items: payload.items,
            ...(skipKot ? { skipKot: true } : {}),
            // Which till rang this round. The order already carries the service
            // area it was opened with; this travels for parity with every other
            // punch even though the round endpoint does not read it today.
            deviceId: getDeviceId(),
          }
        );
        setCart([]);
        setCharges([]);
        // Per-order, like every other punch — see the note in the main reset below.
        setSkipKot(false);
        onPunched?.(data);
        return;
      }

      if (isDelivery && !internal) {
        // Delivery: standalone order (never tied to a spot), carries the delivery block.
        payload.orderType = 'delivery';
        payload.delivery = {
          address: delivery.address.trim(),
          landmark: delivery.landmark.trim() || undefined,
          pinCode: delivery.pinCode.trim(),
          phone: delivery.phone.trim() || undefined,
        };
        payload.deliveryCharge = feeCheck.fee;
        if (skipKot) payload.skipKot = true;
        if (paymentFields.paymentMethod) payload.paymentMethod = paymentFields.paymentMethod;
        if (paymentFields.paymentSplits) payload.paymentSplits = paymentFields.paymentSplits;
        if (manualDiscount) payload.manualDiscount = manualDiscount;
        // SettleSheet's "Settle" (no print) / "Settle & e-bill" choices — see the
        // counter branch below for the full story.
        if (paymentFields.print === false) payload.print = false;
        if (paymentFields.sendEbill) payload.sendEbill = true;
      } else if (target.tableId && !isTakeaway) {
        payload.tableId = target.tableId;
        // The checkbox was added to the dine-in footer (desktop + mobile) so a
        // captain could stop a duplicate ticket on a table punch — but this
        // branch never actually attached the flag to the request. The checkbox
        // rendered, staff checked it, and a KOT printed anyway every time.
        if (skipKot) payload.skipKot = true;
      } else {
        payload.orderType = 'counter';
        payload.isTakeaway = isTakeaway;
        // skipKot flag — counter only
        if (skipKot) payload.skipKot = true;
        // payment (Pay & punch path)
        if (paymentFields.paymentMethod) payload.paymentMethod = paymentFields.paymentMethod;
        if (paymentFields.paymentSplits) payload.paymentSplits = paymentFields.paymentSplits;
        if (manualDiscount) payload.manualDiscount = manualDiscount;
        // SettleSheet's onConfirm body (SettleSheet.jsx:620-752) carries `print: false`
        // for its plain "Settle" button and `sendEbill: true` for "Settle & e-bill" —
        // both were silently dropped here, so "Settle" (no print) always printed
        // anyway and the e-bill never sent.
        if (paymentFields.print === false) payload.print = false;
        if (paymentFields.sendEbill) payload.sendEbill = true;
      }
      // Offer selection (both spot + counter). OrderScreen has no manual-discount
      // UI, so this punch only carries offerId; the SettleSheet enforces XOR with
      // manual discount + loyalty, and the server rejects offer+discount together.
      // overrideOfferId: SettleSheet selected an offer (takes precedence over the
      // OrderScreen-level chip selection since SettleSheet enforces mutual exclusivity).
      const effectiveOfferId = overrideOfferId || selectedOfferId;
      if (effectiveOfferId) payload.offerId = effectiveOfferId;
      // Bogus/internal punches carry no customer (staff meal / comp — not a customer visit).
      // SettleSheet's own body (mode="cart"'s onConfirm) can carry a customerName/Phone
      // it captured/validated itself (required for "Settle & e-bill") — prefer that over
      // this screen's own name/phone fields when the sheet sent one, so the customer the
      // cashier just typed into the sheet's e-bill form actually reaches the order.
      // Only trusted when the setting is on or the cashier asked for an e-bill — in
      // cart mode the sheet echoes this screen's own (possibly hidden, restored)
      // name/phone back, which must not bypass the captureCustomer gate.
      const useSheetCustomer = captureCustomer || Boolean(paymentFields.sendEbill);
      const settleCustomerName = useSheetCustomer ? paymentFields.customerName?.trim() : undefined;
      const settleCustomerPhone = useSheetCustomer ? paymentFields.customerPhone?.trim() : undefined;
      if (!internal && settleCustomerName) payload.customerName = settleCustomerName;
      else if (captureCustomer && !internal && customerName.trim())
        payload.customerName = customerName.trim();
      if (!internal && settleCustomerPhone) payload.customerPhone = settleCustomerPhone;
      else if (captureCustomer && !internal && customerPhone.trim())
        payload.customerPhone = customerPhone.trim();
      if (charges.length)
        payload.charges = charges.map((c) => ({ name: c.name, amount: c.amount }));
      // Bogus punch — internal (₹0, non-sale) order. Server forces total: 0 and
      // ignores payment fields when internal.isInternal is true.
      if (internal) payload.internal = internal;
      // Which till rang this. Counter orders share one table, so the device is the
      // only thing that can tell the Main counter from the Toy shop when the bill
      // needs to print at the right one.
      payload.deviceId = getDeviceId();

      const { data } = await axios.post(
        `/restaurants/${restaurantId}/orders/manual`,
        payload
      );
      setCart([]);
      setCharges([]);
      setCustomerName('');
      setCustomerPhone('');
      setSelectedOfferId(null);
      setShowSettleSheet(false);
      setIsDelivery(false);
      // Was missing, so one stray toggle silently diverted EVERY later punch on
      // this screen to counter — including punches onto a spot.
      setIsTakeaway(fastOrderMode === 'takeaway');
      // Same bug, same block, found the same way — this time at a live shop. "Skip
      // KOT" is a PER-ORDER choice (order.controller.js says so where it reads the
      // flag), but nothing put it back, so one tap sent every later punch from this
      // screen to the kitchen with no ticket. Nothing on screen said so and nothing
      // in the data did either: the order saves normally, and `kotPrints` is simply
      // empty, so the counter only finds out when the food never comes.
      setSkipKot(false);
      setDelivery({ address: '', landmark: '', pinCode: '', phone: '' });
      setDeliveryFee(''); setDeliveryEta(null); setDeliveryNote('');
      setShowDeliveryModal(false);
      onPunched?.(data);
      // Server-confirmed: every routed printer genuinely failed to queue the
      // kitchen ticket (not a deliberate skip). The order still saved — the
      // captain needs to know RIGHT NOW so the kitchen hears about it some
      // other way, not whenever someone notices the food never came. Live
      // incident: Jalaram, 2026-09-10, 4 tables during a network blip.
      if (data?.kotPrintFailed) {
        alert('Order saved, but the kitchen ticket did NOT print. Please tell the kitchen directly.');
      }
    } catch (e) {
      alert(e?.response?.data?.error || 'Failed to punch order');
    } finally {
      placingRef.current = false;
      setPlacing(false);
    }
  }

  /** Dine-in or Punch-pay-later: no payment fields */
  function punch() {
    return punchWithPayload();
  }

  /** Called by SettleSheet onConfirm (Pay & punch path).
   *  Third arg is { offerId, offerCode? } from SettleSheet when user picks an offer there.
   *  Takes precedence over OrderScreen-level selectedOfferId (SettleSheet enforces XOR). */
  function payAndPunch(paymentBody, manualDiscount, offerPayload) {
    return punchWithPayload({
      paymentFields: paymentBody,
      manualDiscount,
      overrideOfferId: offerPayload?.offerId ?? null,
    });
  }

  function hold() {
    onHold?.(cart);
  }

  async function checkDeliveryFee() {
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
  }

  // Sync the ref every render so the stable keydown handler always reads the
  // latest closures. add()/punch() close over fresh cart/customerName/etc. on
  // every render; by writing them here (after definition) the effect registered
  // once with [] deps will pick them up without a stale-closure bug.
  // Use handleItemTap as `add` so keyboard shortcuts 1-9 open the picker when needed
  handlersRef.current = { shown, add: handleItemTap, punch, onHold, onBack, fastOrderMode, fastKeys, menu, favorites, view, q, rawAdd: add, menuById, restaurantId, lastCartItemId, cart, total, needsPicker, removeLine, addPickedLine, setPickerItem, addModifierToLine, hold, setIsTakeaway, setIsDelivery, setShowDeliveryModal, setCustomerName, setCustomerPhone,
    isCounter: !target.tableId, tableNumber: target.tableNumber, payAndPunch, openSettle: () => setShowSettleSheet(true), setSelectedOfferId, offers, setLineNote, setLineQty, setCart, setCharges };

  /* ── render ────────────────────────────────────────────── */
  // Add-round mode inherits the token's channel — offering Dine-in/Takeaway/Delivery
  // there would imply the round could go somewhere else. It can't.
  const showToggle = !isAddRound && (fastOrderMode === 'both' || deliveryAvailable);
  // ONE instance of the toggle, not two hidden by CSS: duplicating it puts two
  // identical buttons in the DOM, which drift and make every accessibility query
  // ambiguous.
  const isNarrow = useIsNarrow();

  const pillCls = (on) =>
    `flex-1 rounded-[9px] py-2 text-[13px] font-black transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 focus-visible:ring-inset ${
      on ? 'bg-slate-900 text-white shadow-sm' : 'bg-transparent text-slate-500'
    }`;

  // Shared 2/3-way mode segmented control (Dine-in · Takeaway · Delivery),
  // rendered in both the desktop sidebar footer and the mobile cart sheet.
  const modeToggle = (
    <div className="flex bg-slate-100 rounded-xl p-[3px] mb-2.5">
      {(fastOrderMode === 'both' || fastOrderMode === 'dine_in') && (
        <button onClick={() => { setIsDelivery(false); setIsTakeaway(false); }}
          disabled={lockedToTakeaway}
          title={lockedToTakeaway ? 'This order has a takeaway-only item' : undefined}
          className={`${pillCls(!isDelivery && !isTakeaway)} disabled:opacity-40 disabled:cursor-not-allowed`}
          aria-pressed={!isDelivery && !isTakeaway}>
          Dine-in
        </button>
      )}
      {(fastOrderMode === 'both' || fastOrderMode === 'takeaway') && (
        <button onClick={() => { setIsDelivery(false); setIsTakeaway(true); }}
          className={pillCls(!isDelivery && isTakeaway)} aria-pressed={!isDelivery && isTakeaway}>
          Takeaway
        </button>
      )}
      {deliveryAvailable && (
        <button onClick={() => { setIsTakeaway(false); setIsDelivery(true); setShowDeliveryModal(true); }}
          className={pillCls(isDelivery)} aria-pressed={isDelivery}>
          Delivery
        </button>
      )}
    </div>
  );

  /** Confirmed the switch: flip the order to takeaway, then add the dish. The reprice
      effect picks up the existing lines as soon as the channel changes. */
  const confirmTakeawaySwitch = () => {
    const m = pendingTakeawayItem;
    setPendingTakeawayItem(null);
    if (!m) return;
    setIsDelivery(false);
    setIsTakeaway(true);
    if (needsPicker(m)) setPickerItem(m); else add(m);
  };

  const closeDeliveryModal = () => { setShowDeliveryModal(false); if (!delivery.address.trim()) setIsDelivery(false); };
  const saveDeliveryModal = () => {
    if (!delivery.address.trim()) { alert('Enter a delivery address'); return; }
    if (!/^\d{6}$/.test(delivery.pinCode.trim())) { alert('Enter a valid 6-digit pincode'); return; }
    if (delivery.phone.trim() && !isValidPhone(delivery.phone)) { alert('Enter a valid 10-digit phone'); return; }
    if (feeCheck.error) { alert(feeCheck.error); return; }
    setShowDeliveryModal(false);
  };

  // Compact one-line summary shown in the order panel; tap to open the modal.
  const deliverySummary = (
    <button type="button" onClick={() => setShowDeliveryModal(true)}
      className="w-full text-left mb-2 rounded-xl border border-blue-200 bg-blue-50/60 px-3 py-2 hover:bg-blue-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-black uppercase tracking-wider text-blue-700">Delivery</span>
        <span className="text-[11px] font-bold text-blue-600">Edit</span>
      </div>
      {delivery.address.trim() ? (
        <div className="text-[13px] font-semibold text-slate-800 truncate">{delivery.address}{delivery.pinCode ? ` · ${delivery.pinCode}` : ''}</div>
      ) : (
        <div className="text-[13px] font-semibold text-amber-600">Tap to add delivery address</div>
      )}
      <div className="text-[12px] text-slate-500 tabular-nums">Fee ₹{feeCheck.fee}{deliveryEta != null ? ` · ~${deliveryEta} min` : ''}</div>
    </button>
  );

  // Delivery-details form fields (address/landmark/pincode/phone + advisory, overridable fee),
  // shown inside the modal.
  const deliveryForm = (
    <div className="space-y-2">
      <input type="text" placeholder="Delivery address" value={delivery.address}
        onChange={(e) => setDelivery((d) => ({ ...d, address: e.target.value }))}
        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-[13px]" />
      <input type="text" placeholder="Landmark (optional)" value={delivery.landmark}
        onChange={(e) => setDelivery((d) => ({ ...d, landmark: e.target.value }))}
        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-[13px]" />
      <div className="flex gap-2">
        <input type="tel" inputMode="numeric" placeholder="Pincode" value={delivery.pinCode}
          onChange={(e) => setDelivery((d) => ({ ...d, pinCode: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
          onBlur={checkDeliveryFee}
          className="w-28 rounded-lg border border-slate-200 px-3 py-2 text-[13px]" />
        <input type="tel" inputMode="tel" placeholder="Phone" value={delivery.phone}
          onChange={(e) => setDelivery((d) => ({ ...d, phone: e.target.value }))}
          className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-[13px]" />
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-medium text-slate-600">Delivery fee ₹</span>
        <input type="number" min="0" max="5000" placeholder="0" value={deliveryFee}
          onChange={(e) => setDeliveryFee(e.target.value)}
          aria-invalid={feeCheck.error ? 'true' : undefined}
          aria-describedby={feeCheck.error ? 'delivery-fee-error' : undefined}
          className={`w-24 rounded-lg border px-3 py-2 text-[13px] ${feeCheck.error ? 'border-red-400' : 'border-slate-200'}`} />
        {checkingDelivery && <span className="text-xs text-slate-400">checking…</span>}
        {deliveryEta != null && <span className="text-xs text-slate-500">~{deliveryEta} min</span>}
      </div>
      {feeCheck.error && <p id="delivery-fee-error" role="alert" className="text-xs text-red-600">{feeCheck.error}</p>}
      {deliveryNote && <p className="text-xs text-amber-600">{deliveryNote}</p>}
    </div>
  );

  /**
   * Open item — a dish the menu does not have, typed by name and price.
   *
   * Price is required and must be above zero. A zero-priced open line is either a
   * slip or a giveaway somebody is hiding; comps belong in the discount flow,
   * which is already audited.
   */
  const openItemModal = openItemOpen ? (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={() => setOpenItemOpen(false)}>
      <form
        className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); addOpenItem(); }}
        role="dialog"
        aria-modal="true"
        aria-label="Add open item"
      >
        <h3 className="text-[16px] font-black text-slate-900">Open item</h3>
        <p className="mt-1 text-[12px] text-slate-500">
          Something not on the menu. It bills and prints like any dish, but deducts no stock.
        </p>

        <label className="mt-4 block text-[12px] font-bold text-slate-600" htmlFor="open-item-name">Item name</label>
        <input
          id="open-item-name"
          autoFocus
          type="text"
          value={openItemName}
          onChange={(e) => setOpenItemName(e.target.value)}
          placeholder="e.g. Wafer packet"
          maxLength={120}
          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />

        <div className="mt-3 flex gap-2">
          <div className="flex-1">
            <label className="block text-[12px] font-bold text-slate-600" htmlFor="open-item-price">Price ₹</label>
            <input
              id="open-item-price"
              type="number"
              inputMode="decimal"
              min="1"
              value={openItemPrice}
              onChange={(e) => setOpenItemPrice(e.target.value)}
              /* No placeholder digits. A grey "20" sitting in a price box reads
                 as a value already filled in, or as a ceiling — a captain at
                 Jalaram reported not being able to ring more than ₹20 on a
                 field that has never had an upper bound. The label above
                 already says what this is. */
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>
          <div className="w-24">
            <label className="block text-[12px] font-bold text-slate-600" htmlFor="open-item-qty">Qty</label>
            <input
              id="open-item-qty"
              type="number"
              inputMode="numeric"
              min="1"
              max="99"
              value={openItemQty}
              onChange={(e) => setOpenItemQty(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>
        </div>

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => setOpenItemOpen(false)}
            className="flex-1 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
            style={{ minHeight: 44 }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!openItemName.trim() || !(Number(openItemPrice) > 0)}
            className="flex-[1.4] rounded-xl bg-blue-600 py-2.5 text-sm font-black text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ minHeight: 44 }}
          >
            Add to cart
          </button>
        </div>
      </form>
    </div>
  ) : null;

  // Takeaway-only confirmation — states plainly what the switch will cost, because it
  // silently changes the price of everything already in the cart.
  const takeawayOnlyModal = pendingTakeawayItem ? (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={() => setPendingTakeawayItem(null)}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Takeaway only">
        <h3 className="text-[16px] font-black text-slate-900">{pendingTakeawayItem.name} is takeaway only</h3>
        <p className="mt-2 text-sm text-slate-600">
          {repriceOnSwitch.count > 0
            ? `Switching this order to Takeaway will reprice ${repriceOnSwitch.count} item${repriceOnSwitch.count === 1 ? '' : 's'} — ${rupee(repriceOnSwitch.before)} to ${rupee(repriceOnSwitch.after)}.`
            : 'This order will switch to Takeaway. Dine-in stays off while the item is in the cart.'}
        </p>
        <div className="mt-4 flex gap-2">
          <button
            onClick={() => setPendingTakeawayItem(null)}
            className="flex-1 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            onClick={confirmTakeawaySwitch}
            className="flex-[1.4] rounded-xl bg-slate-900 py-2.5 text-sm font-black text-white hover:bg-slate-800"
          >
            Switch to Takeaway
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // Centered modal for capturing delivery details — keeps the order panel clean.
  const deliveryModal = showDeliveryModal ? (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={closeDeliveryModal}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[16px] font-black text-slate-900">Delivery details</h3>
          <button type="button" onClick={closeDeliveryModal} aria-label="Close"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 transition-colors">
            <XIcon className="w-4 h-4" />
          </button>
        </div>
        {deliveryForm}
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={closeDeliveryModal}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-[14px] font-bold text-slate-700 hover:bg-slate-50 transition-colors">
            Cancel
          </button>
          <button type="button" onClick={saveDeliveryModal}
            className="flex-1 rounded-xl bg-blue-600 py-2.5 text-[14px] font-black text-white hover:bg-blue-700 transition-colors">
            Save
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* ── Top bar: back + spot label + search + compact customer inputs (md+) ── */}
      <div className={`flex items-center gap-2 pl-3.5 py-2 bg-white max-md:bg-[#f6f6f4] border-b border-slate-200 max-md:border-b-transparent shrink-0 ${fullscreen ? 'pr-[132px]' : 'pr-3.5'}`}>
        {/* In fullscreen, this replaces FullScreenPos's floating top-left
            "Signed in as" badge — shown inline, beside the spot label,
            instead of an absolute overlay with no reserved space. */}
        {fullscreen && <SignedInAvatar user={user} />}
        <button
          onClick={onBack}
          aria-label="Back"
          className="p-2.5 bg-slate-100 border border-slate-200 rounded-lg text-slate-800 hover:bg-slate-200 transition-colors max-md:bg-white max-md:border-transparent max-md:rounded-xl max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_8px_18px_-12px_rgba(12,10,9,0.3)]"
        >
          <BackIcon className="w-4 h-4" />
        </button>
        <span className="text-[16px] font-black text-slate-900">
          {target.label || (target.tableId ? `Spot` : 'Counter')}
        </span>
        {/* Search */}
        <div className="ml-auto flex items-center gap-2 bg-slate-100 border border-slate-200 rounded-xl px-3 py-2 max-md:py-2.5 min-w-0 flex-1 max-w-xs max-md:bg-white max-md:border-transparent max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_8px_18px_-12px_rgba(12,10,9,0.3)]">
          <SearchIcon className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={searchRef}
            className="flex-1 bg-transparent outline-none text-sm text-slate-800 placeholder-slate-400 min-w-0"
            placeholder="Search items…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search items"
          />
        </div>
        {posVoiceEnabled && (
          <button
            type="button"
            onClick={() => { if (!slingVoiceOn) startSlingVoice(); else toggleSlingVoice(); }}
            aria-label={slingVoiceMuted ? 'Voice muted' : (slingVoiceOn ? 'Voice listening' : 'Start voice')}
            aria-pressed={slingVoiceOn && !slingVoiceMuted}
            title={slingLastHeard || 'Sling voice — "chotu" bolke command do'}
            className={`shrink-0 p-2 rounded-lg border transition-colors ${slingVoiceOn && !slingVoiceMuted
              ? (slingAwake ? 'bg-green-100 border-green-400 text-green-700 animate-pulse' : 'bg-green-50 border-green-300 text-green-700')
              : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-100'}`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4" aria-hidden="true">
              <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
              <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v3" />
            </svg>
          </button>
        )}
        {/* Compact customer inputs — md+ only, same state as mobile row below */}
        {captureCustomer && (
          <div data-testid="header-customer-inputs" className="hidden md:block shrink-0">
            <CustomerAutocomplete
              variant="header"
              restaurantId={restaurantId}
              customerName={customerName}
              customerPhone={customerPhone}
              setCustomerName={setCustomerName}
              setCustomerPhone={setCustomerPhone}
            />
          </div>
        )}
        {/* Mobile: person-icon toggles the customer row (collapsed by default) */}
        {captureCustomer && (
          <button
            type="button"
            onClick={() => setShowCustomer((v) => !v)}
            aria-label="Customer details"
            aria-expanded={showCustomer}
            className={`md:hidden relative shrink-0 flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${showCustomer ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 shadow-[0_1px_2px_rgba(12,10,9,0.05),0_8px_18px_-12px_rgba(12,10,9,0.3)]'}`}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" strokeLinecap="round" /></svg>
            {!showCustomer && (customerName || customerPhone) && (
              <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-blue-600 ring-2 ring-white" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {/* ── Customer capture row — narrow only (< md), collapsed behind the person icon ── */}
      {captureCustomer && showCustomer && (
        <div className="md:hidden flex gap-2 px-3.5 py-2 bg-white border-b border-slate-200 shrink-0">
          <CustomerAutocomplete
            variant="row"
            restaurantId={restaurantId}
            customerName={customerName}
            customerPhone={customerPhone}
            setCustomerName={setCustomerName}
            setCustomerPhone={setCustomerPhone}
          />
        </div>
      )}

      {/* ── Order mode — narrow only ──────────────────────────────────────
          Above the grid, not in the cart. The mode filters the menu by service
          type and, where channel pricing is configured, decides the price of
          every line — so it has to be settable BEFORE anything is punched. Its
          only copy on a phone used to live in the cart sheet, which cannot be
          opened until the cart has something in it. */}
      {showToggle && isNarrow && (
        <div className="px-3.5 pt-2 bg-white border-b border-slate-200 shrink-0">
          {modeToggle}
        </div>
      )}

      {/* ── Main body: [rail md+] + item grid + cart ── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">

        {/* ── Left category rail — md+ only (hidden on narrow) ── */}
        <aside
          data-testid="category-rail"
          className="hidden md:flex flex-col w-[200px] shrink-0 bg-white border-r border-slate-200 overflow-y-auto"
        >
          {/* ── Offers entry — pinned first in the rail, above Faves/All ── */}
          {/* Hidden when there are no live non-price_override offers */}
          {liveOfferCount > 0 && (
            <button
              data-testid="offers-rail-entry"
              aria-pressed={view === 'offers' && !q.trim()}
              aria-label="Offers"
              onClick={() => { setView('offers'); setQ(''); }}
              className={`flex items-center gap-2 w-full px-3 text-left transition-colors border-b focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 focus-visible:ring-inset ${
                view === 'offers' && !q.trim()
                  ? 'bg-orange-500 text-white border-orange-400'
                  : 'bg-orange-50 text-orange-700 border-orange-100 hover:bg-orange-100'
              }`}
              style={{ minHeight: 44 }}
            >
              {/* Inline SVG tag icon — no emoji */}
              <TagIcon className="w-4 h-4 shrink-0" />
              <span className="flex-1 text-[13px] font-black">Offers</span>
              {/* Count badge */}
              <span
                className={`text-[11px] font-black tabular-nums rounded-full px-1.5 py-0.5 min-w-[20px] text-center leading-none ${
                  view === 'offers' && !q.trim()
                    ? 'bg-white/30 text-white'
                    : 'bg-orange-500 text-white'
                }`}
              >
                {liveOfferCount}
              </span>
            </button>
          )}

          {/* Faves + All pill row.
               IMPORTANT: content is wrapped in child spans (no direct text nodes on the
               button element itself) so that @testing-library getByText('Faves') and
               getByText('All') only match the mobile-chip buttons, keeping existing tests green. */}
          <div className="flex gap-1.5 p-2.5">
            {/* Faves — always dark, active when cat=favorites */}
            <button
              aria-pressed={cat === 'favorites' && !q.trim() && view !== 'offers'}
              aria-label="Faves"
              onClick={() => { setCat('favorites'); setQ(''); setView('items'); }}
              className={`flex-1 flex items-center justify-center rounded-full py-1.5 text-[12px] font-black transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
                cat === 'favorites' && !q.trim() && view !== 'offers'
                  ? 'bg-slate-900 text-white ring-2 ring-blue-400 ring-offset-1'
                  : 'bg-slate-900 text-white hover:bg-slate-700'
              }`}
              style={{ minHeight: 44 }}
            >
              {/* Label + count in child spans (NO direct text nodes on outer span)
                   so getByText('Faves') only matches the mobile chip button */}
              <span className="flex items-center gap-1">
                <StarIcon className="w-3 h-3" />
                <span>Faves</span>
                <span className="text-[10px] font-black tabular-nums leading-none opacity-80">{favorites.length}</span>
              </span>
            </button>
            {/* All — outline, active when cat=all */}
            <button
              aria-pressed={cat === 'all' && !q.trim() && view !== 'offers'}
              aria-label="All"
              onClick={() => { setCat('all'); setQ(''); setView('items'); }}
              className={`flex-1 flex items-center justify-center rounded-full py-1.5 text-[12px] font-black transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${
                cat === 'all' && !q.trim() && view !== 'offers'
                  ? 'bg-blue-50 border-2 border-blue-500 text-blue-700'
                  : 'border-2 border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
              style={{ minHeight: 44 }}
            >
              {/* Label + count in child spans (NO direct text nodes on outer span)
                   so getByText('All') only matches the mobile chip button */}
              <span className="flex items-center gap-1">
                <span>All</span>
                <span className="text-[10px] font-black tabular-nums leading-none opacity-80">{(menu || []).length}</span>
              </span>
            </button>
          </div>

          {/* "Categories" divider label + arrange toggle */}
          <div className="flex items-center justify-between px-3 pt-0.5 pb-1.5">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Categories</span>
            {menuCategories.length > 1 && !arranging && (
              <button
                type="button"
                onClick={() => setArranging(true)}
                className="text-[10px] font-black uppercase tracking-wider text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                Arrange
              </button>
            )}
          </div>

          {arranging && (
            <CategoryArranger
              categories={menuCategories}
              colourFor={(c) => catColour(c, categoryColors)}
              onCancel={() => setArranging(false)}
              onSave={saveCategoryOrder}
            />
          )}

          {/* One row per menu category */}
          {!arranging && menuCategories.map((c) => {
            const isActive = cat === c && !q.trim() && view !== 'offers';
            const colour = catColour(c, categoryColors);
            const count = (menu || []).filter((m) => m.category === c).length;
            return (
              <button
                key={c}
                aria-pressed={isActive}
                aria-label={c}
                onClick={() => { setCat(c); setQ(''); setView('items'); }}
                className={`relative flex items-center gap-2 w-full px-3 text-left cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 focus-visible:ring-inset ${
                  isActive ? 'bg-blue-50' : 'hover:bg-slate-50 active:bg-slate-100'
                }`}
                style={{ minHeight: 44 }}
              >
                {/* Blue inset left bar when active */}
                {isActive && (
                  <span
                    className="absolute left-0 inset-y-0 w-[3px] bg-blue-500 rounded-r"
                    aria-hidden="true"
                  />
                )}
                {/* Colour square */}
                <span
                  className="w-3 h-3 rounded-[3px] shrink-0"
                  style={{ backgroundColor: colour }}
                  aria-hidden="true"
                />
                {/* Category name */}
                <span
                  className={`flex-1 text-[13px] truncate ${
                    isActive ? 'font-bold text-slate-900' : 'font-medium text-slate-700'
                  }`}
                >
                  {c}
                </span>
                {/* Item count */}
                <span
                  className={`text-[11px] font-bold tabular-nums shrink-0 ${
                    isActive ? 'text-blue-600' : 'text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </aside>

        {/* ── Center: category bar (narrow) + item grid + hint bar ── */}
        <div data-testid="item-pane" className="flex-1 flex flex-col min-w-0 min-h-0 border-r border-slate-200">
          {/* Category bar — narrow only (< md); single horizontal-scroll row */}
          <div className="md:hidden bg-[#f6f6f4] shrink-0">
            <div
              className="overflow-x-auto whitespace-nowrap px-3.5 py-2 flex gap-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              role="list"
              aria-label="Categories"
            >
              {/* Offers chip — pinned first, the narrow-screen equivalent of the
                  left rail's offers-rail-entry (that rail is md+ only, so without
                  this a phone had no way to reach the deal-cards view at all).
                  Hidden when there are no live non-price_override offers. */}
              {liveOfferCount > 0 && (
                <button
                  role="listitem"
                  data-testid="chip-offers"
                  aria-pressed={view === 'offers' && !q.trim()}
                  aria-label="Offers"
                  onClick={() => { setView('offers'); setQ(''); }}
                  className={`inline-flex items-center gap-1.5 shrink-0 rounded-2xl px-3.5 min-h-[42px] text-[13px] font-black transition-all cursor-pointer active:scale-[0.97] motion-reduce:active:scale-100 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40 ${
                    view === 'offers' && !q.trim()
                      ? 'bg-orange-500 text-white'
                      : 'bg-orange-50 text-orange-700 border-2 border-orange-200'
                  }`}
                >
                  <TagIcon className="w-3.5 h-3.5 shrink-0" />
                  Offers
                  <span
                    className={`text-[10px] font-black tabular-nums rounded-full px-1.5 py-0.5 min-w-[18px] text-center leading-none ${
                      view === 'offers' && !q.trim() ? 'bg-white/30 text-white' : 'bg-orange-500 text-white'
                    }`}
                  >
                    {liveOfferCount}
                  </span>
                </button>
              )}
              {categories.map((c) => {
                const isActive = cat === c && !q.trim();
                const isFave = c === 'favorites';
                const isAll = c === 'all';
                const colour = isFave || isAll ? '#0f172a' : catColour(c, categoryColors);
                return (
                  <button
                    key={c}
                    role="listitem"
                    data-testid={isFave ? 'chip-faves' : isAll ? 'chip-all' : undefined}
                    onClick={() => { setCat(c); setQ(''); setView('items'); }}
                    className={`inline-flex items-center gap-1.5 shrink-0 rounded-2xl px-3.5 min-h-[42px] text-[13px] font-bold transition-all cursor-pointer active:scale-[0.97] motion-reduce:active:scale-100 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${
                      isActive
                        ? 'bg-[#eff4ff] text-[#1d4ed8] shadow-[inset_0_0_0_1.6px_#bcd3ff]'
                        : 'bg-white text-slate-700 shadow-[0_1px_2px_rgba(12,10,9,0.05),0_6px_16px_-12px_rgba(12,10,9,0.28)]'
                    }`}
                    aria-pressed={isActive}
                  >
                    {isFave
                      ? <StarIcon className="w-3.5 h-3.5" />
                      : (!isAll && <span className="h-2 w-2 rounded-full shrink-0" style={{ background: colour }} aria-hidden="true" />)}
                    {isFave ? 'Faves' : isAll ? 'All' : c}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── Deal cards OR item grid — conditional on the active view ── */}
          {view === 'offers' && !q.trim() ? (
            /* ── Offers deal-cards view ── */
            <div
              data-testid="deal-cards"
              className="flex-1 min-h-0 overflow-y-auto p-3"
            >
              {dealCardOffers.length === 0 ? (
                <div className="text-sm text-slate-400 py-8 text-center">No active offers</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {dealCardOffers.map((row) => {
                    const offerDef = (offers || []).find((o) => o._id === row.offerId);
                    const isCombo = row.type === 'combo';
                    const comboItems = isCombo && Array.isArray(offerDef?.comboItems)
                      ? offerDef.comboItems
                      : [];
                    // Which combo items actually resolve to a live menu item. An offer that
                    // points at deleted/renamed items must NOT silently apply with nothing.
                    const resolveItem = (ci) => (menu || []).find((mi) => String(mi._id) === String(ci.itemId));
                    const missingCount = comboItems.filter((ci) => !resolveItem(ci)).length;
                    const allMissing = isCombo && comboItems.length > 0 && missingCount === comboItems.length;

                    // Saving to display: use discountPreview when eligible (cart already has items),
                    // else compute from menu prices vs comboPrice (always visible on the card).
                    let saving = row.discountPreview;
                    if (isCombo && saving === 0 && offerDef?.comboPrice != null) {
                      const comboTotal = comboItems.reduce((s, ci) => {
                        const m = (menu || []).find((mi) => String(mi._id) === String(ci.itemId));
                        return s + (m ? effectivePrice(m) : 0) * (ci.qty || 1);
                      }, 0);
                      saving = Math.max(0, comboTotal - offerDef.comboPrice);
                    }

                    // Display price: comboPrice for combo; fixed shows "₹X off" label; percentage shows "X% off".
                    const displayPrice = isCombo ? offerDef?.comboPrice : null;
                    const fixedDiscount = !isCombo && row.type === 'fixed' ? offerDef?.value : null;

                    return (
                      <div
                        key={row.offerId}
                        className="bg-white rounded-xl border border-orange-200 overflow-hidden shadow-sm flex flex-col"
                      >
                        {/* Card header */}
                        <div className="flex items-center gap-2 px-4 py-3 bg-orange-50 border-b border-orange-100">
                          <TagIcon className="w-4 h-4 text-orange-600 shrink-0" />
                          <span className="font-black text-[14px] text-slate-900 flex-1 leading-snug">
                            {row.label}
                          </span>
                          {saving > 0 && (
                            <span className="text-[10px] font-black tabular-nums bg-green-500 text-white rounded-full px-2 py-0.5 shrink-0">
                              save {rupee(saving)}
                            </span>
                          )}
                        </div>

                        {/* Included item chips (combo only) */}
                        {isCombo && comboItems.length > 0 && (
                          <div className="px-4 py-2 flex flex-wrap gap-1.5 border-b border-slate-100">
                            {comboItems.map((ci, idx) => {
                              const m = resolveItem(ci);
                              const chipLabel = m?.name || ci.name || `Item ${idx + 1}`;
                              return (
                                <span
                                  key={idx}
                                  className={`inline-flex items-center gap-1 text-[11px] font-bold rounded-full px-2.5 py-1 leading-none ${m ? 'bg-slate-100 text-slate-700' : 'bg-red-50 text-red-600 line-through'}`}
                                  title={m ? undefined : 'This item is no longer on the menu'}
                                >
                                  {ci.qty > 1 && (
                                    <span className={m ? 'text-slate-500 font-black' : 'text-red-400 font-black'}>
                                      {ci.qty}×
                                    </span>
                                  )}
                                  {chipLabel}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {/* Price + Add button row */}
                        <div className="flex items-center justify-between gap-2 px-4 py-3 mt-auto">
                          <div className="leading-none">
                            {displayPrice != null ? (
                              <span className="text-[18px] font-black tabular-nums text-slate-900">
                                {rupee(displayPrice)}
                              </span>
                            ) : fixedDiscount != null ? (
                              <span className="text-[15px] font-black tabular-nums text-orange-600">
                                {rupee(fixedDiscount)} off
                              </span>
                            ) : row.type === 'percentage' ? (
                              <span className="text-[15px] font-black tabular-nums text-orange-600">
                                {offerDef?.value}% off
                              </span>
                            ) : null}
                          </div>
                          <button
                            aria-label={`Add ${row.label}`}
                            disabled={allMissing}
                            onClick={() => {
                              if (isCombo) {
                                let added = 0;
                                comboItems.forEach((ci) => {
                                  const item = resolveItem(ci);
                                  if (item) {
                                    const qty = ci.qty || 1;
                                    for (let i = 0; i < qty; i++) add(item);
                                    added += 1;
                                  }
                                });
                                // All items gone → don't apply a discount to an empty cart.
                                if (added === 0) {
                                  alert("This offer's items are no longer on the menu. Please fix the offer in Offers settings before using it.");
                                  return;
                                }
                                if (added < comboItems.length) {
                                  alert(`Heads up: ${comboItems.length - added} item(s) in this offer are no longer on the menu and were skipped — please fix the offer.`);
                                }
                                // Combos auto-apply from the cart (see autoCombo) — no
                                // longer occupy the single manual offer slot.
                              } else {
                                // Non-combo (%/fixed/code): select it as the manual offer.
                                setSelectedOfferId(row.offerId);
                              }
                              // Return to the item grid so the user sees the cart updating
                              setView('items');
                            }}
                            className={`flex items-center gap-1.5 text-white text-[13px] font-black rounded-xl px-4 py-2 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60 ${allMissing ? 'bg-slate-300 cursor-not-allowed' : 'bg-orange-500 hover:bg-orange-600 active:bg-orange-700'}`}
                            style={{ minHeight: 40 }}
                          >
                            <PlusIcon className="w-3.5 h-3.5" />
                            {allMissing ? 'Unavailable' : isCombo ? 'Add' : 'Select'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* ── Normal item grid — 2 cols narrow → 4 md+ ── */
            <div className="flex-1 min-h-0 overflow-y-auto p-3 max-md:bg-[#f6f6f4] max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2.5 max-md:gap-3 content-start items-start auto-rows-max">
              {shown.length === 0 && (
                <div className="col-span-2 md:col-span-3 lg:col-span-4 xl:col-span-5 py-8 text-center">
                  <div className="text-sm text-slate-400">No items</div>
                  {/* The moment the cashier learns the dish is missing. Offering it
                      HERE, with what they typed already filled in, beats making them
                      clear the box and type "open" instead. */}
                  {openItemsOn && q.trim() && (
                    <button
                      type="button"
                      onClick={() => { setOpenItemName(q.trim()); setOpenItemOpen(true); }}
                      className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-[13px] font-black text-blue-700 hover:bg-blue-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                      style={{ minHeight: 44 }}
                    >
                      Add “{q.trim()}” as an open item
                    </button>
                  )}
                </div>
              )}
              {/* order-last because this is a grid child — without it the hint
                  would be laid out as the first cell instead of below. */}
              {serviceTypesOn && hiddenCount > 0 && (
                <p className="order-last col-span-2 md:col-span-3 lg:col-span-4 xl:col-span-5 pt-2 text-xs text-slate-400">
                  {hiddenHint(hiddenCount, serviceChannel)}
                </p>
              )}
              {shown.map((m, idx) => {
                const qty = qtyOf(m._id);
                const colour = catColour(m.category, categoryColors);
                const base = baseDisplayPrice(m);
                const effective = effectivePrice(m);
                const hasOffer = effective < base;
                const soldOut = m.isAvailable === false;
                return (
                  <button
                    key={m._id}
                    onClick={() => handleItemTap(m)}
                    disabled={soldOut}
                    aria-disabled={soldOut}
                    className={`relative text-left bg-white rounded-xl max-md:rounded-2xl overflow-hidden transition-all motion-reduce:active:scale-100 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 ${
                      // Photos off: the tile would otherwise collapse to two lines of text,
                      // which is both cramped to look at and a small tap target on a POS.
                      // A floor height keeps the grid even when names wrap to one vs two lines.
                      showImages ? '' : 'min-h-[92px] flex flex-col justify-center '
                    }${
                      soldOut
                        ? 'cursor-not-allowed opacity-60 border border-slate-200'
                        : `cursor-pointer active:scale-[0.98] ${qty
                            ? 'border-2 border-blue-600 shadow-md max-md:border-0 max-md:shadow-[0_2px_10px_-2px_rgba(37,99,235,0.35)] max-md:ring-1 max-md:ring-blue-500/40'
                            : 'border border-slate-200 hover:border-slate-300 hover:shadow-sm max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]'}`
                    }`}
                    style={{ borderTopColor: colour, borderTopWidth: 4 }}
                    aria-label={soldOut ? `${m.name} — out of stock` : `${m.name} — ${rupee(effective)}`}
                  >
                    {soldOut && (
                      <span className="absolute inset-x-0 top-1/2 z-20 -translate-y-1/2 mx-auto w-max rounded bg-gray-900/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                        Out of stock
                      </span>
                    )}
                    {/* Fast-key keycap — keyboard-only, hidden on touch (max-md) */}
                    {idx < 9 && (
                      <span
                        className="absolute top-1.5 left-1.5 z-10 max-md:hidden bg-slate-900 text-white rounded-[5px] text-[11px] font-black leading-none px-1.5 py-[3px]"
                        style={{ fontFamily: 'monospace' }}
                        aria-hidden="true"
                      >
                        {idx + 1}
                      </span>
                    )}

                    {/* Top-right: qty badge for PICKER items (their qty is edited via the
                        picker, not inline); veg dot when nothing is in the cart yet. Plain
                        items with qty>0 get the inline − n + stepper in the Info block below. */}
                    {qty > 0 ? (
                      <span className={`absolute top-1.5 right-1.5 z-10 bg-blue-600 text-white rounded-full text-[11px] font-black min-w-[20px] h-5 items-center justify-center px-1 ${hasOptions(m) ? 'flex' : 'hidden md:flex'}`}>
                        {qty}
                      </span>
                    ) : m.isVeg ? (
                      <span
                        className="absolute top-2 right-2 z-10 w-3 h-3 rounded-full border-2 border-white"
                        style={{ backgroundColor: '#22c55e' }}
                        aria-label="Veg"
                      />
                    ) : null}

                    {/* Photo / colour tile — proper aspect ratio so dishes aren't cropped to a sliver.
                        Omitted entirely when settings.fastPos.showImages is off: the point of that
                        toggle is a denser text-only grid, and the letter placeholder takes exactly as
                        much room as a photo would. */}
                    {showImages && (
                    <div
                      data-testid="menu-tile-media"
                      className="aspect-[4/3] w-full flex items-center justify-center overflow-hidden"
                      style={
                        m.imageUrl
                          ? {
                              // Photo only in backgroundImage (never combine with a gradient — a bad
                              // gradient value drops the whole property, hiding the image). The tint
                              // is a SEPARATE backgroundColor so a broken/slow image falls back to a
                              // coloured card instead of blank white.
                              backgroundImage: `url(${m.imageUrl})`,
                              backgroundSize: 'cover',
                              backgroundPosition: 'center',
                              backgroundColor: `${colour}22`,
                            }
                          : {
                              background: `linear-gradient(135deg, ${colour}33, ${colour}66)`,
                            }
                      }
                    >
                      {!m.imageUrl && (
                        <span
                          className="text-[28px] font-black leading-none select-none"
                          style={{ color: colour, opacity: 0.55 }}
                          aria-hidden="true"
                        >
                          {(m.name || '?').trim().charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>
                    )}

                    {/* Info */}
                    <div className={showImages ? 'p-2' : 'px-2.5 py-3'}>
                      {/* With photos hidden the name becomes the topmost content, so it has to
                          reserve room for the badges that are absolutely positioned over what
                          WAS the photo: the fast-key keycap (top-left, keyboard-only so md+
                          only) and the veg dot / qty badge (top-right). Without this the badge
                          sits on the text and "Americano" reads as "mericano". */}
                      <div
                        title={m.name}
                        className={`text-[13px] font-extrabold text-slate-900 leading-tight line-clamp-2 break-words${
                          showImages ? '' : ` pr-5${idx < 9 ? ' md:pl-7' : ''}`
                        }`}
                      >
                        {m.name}
                      </div>
                      <div className="text-[12px] text-slate-500 mt-0.5 flex items-center gap-1 flex-wrap">
                        {hasOffer ? (
                          <>
                            <span className="line-through tabular-nums text-slate-400 font-medium">{rupee(base)}</span>
                            <span className="font-black tabular-nums text-orange-600">{rupee(effective)}</span>
                            {/* Happy-hour tag — inline SVG tag icon */}
                            <span className="inline-flex items-center gap-0.5 bg-orange-100 text-orange-700 rounded px-1 py-0.5 text-[10px] font-black leading-none">
                              <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                                <path d="M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
                                <circle cx="7" cy="7" r="1.5" />
                              </svg>
                              offer
                            </span>
                          </>
                        ) : (
                          <span className="font-black tabular-nums text-slate-800">{rupee(base)}</span>
                        )}
                      </div>
                      {/* Inline − n + stepper for plain items already in the cart. Controls are
                          role="button" spans (NOT <button>, which can't nest in the card button)
                          and stopPropagation so the card's tap-to-add never double-fires. */}
                      {qty > 0 && !hasOptions(m) && (
                        <span
                          className="mt-1.5 md:hidden inline-flex items-center overflow-hidden rounded-lg border-2 border-blue-600"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label={`Remove one ${m.name}`}
                            onClick={(e) => { e.stopPropagation(); dec(m._id); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); dec(m._id); } }}
                            className="flex h-8 w-8 select-none items-center justify-center text-lg font-black text-blue-600"
                          >
                            −
                          </span>
                          <span className="w-6 select-none text-center text-sm font-black tabular-nums text-slate-900">{qty}</span>
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label={`Add one ${m.name}`}
                            onClick={(e) => { e.stopPropagation(); add(m); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); add(m); } }}
                            className="flex h-8 w-8 select-none items-center justify-center bg-blue-600 text-lg font-black text-white"
                          >
                            +
                          </span>
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Shortcut hint bar — keyboard-only, hidden on touch (max-md) + while viewing deal cards */}
          {!(view === 'offers' && !q.trim()) && (
            <div className="max-md:hidden bg-slate-900 text-slate-300 px-3.5 py-1.5 text-[12px] flex gap-4 flex-wrap shrink-0" style={{ fontFamily: 'monospace' }}>
              <span><b className="text-white">1–9</b> add</span>
              <span><b className="text-white">/</b> search</span>
              <span><b className="text-white">T</b> takeaway</span>
              <span><b className="text-white">H</b> hold</span>
              <span><b className="text-white">Enter</b> punch</span>
            </div>
          )}
        </div>

        {/* ── Right: cart sidebar — hidden on narrow, flex col on md+ (E9) ── */}
        <div
          data-testid="cart-sidebar"
          className="hidden md:flex w-[340px] shrink-0 bg-white flex-col min-h-0"
        >
          <div className="px-3.5 py-2.5 border-b border-slate-100 text-[14px] font-black text-slate-900 shrink-0">
            Order · {punchDestination}
          </div>

          {/* Cart lines */}
          <div className="flex-1 overflow-y-auto px-3.5 py-2">
            {isDelivery && deliverySummary}
            {cart.length === 0 && (
              <div className="text-sm text-slate-400 pt-2">Tap items to add…</div>
            )}
            {cart.map((c) => (
              <div
                key={c.lineId ?? c.menuItemId}
                className="flex items-center justify-between py-2 border-b border-slate-100"
              >
                <div className="min-w-0 flex-1 pr-2">
                  <div className="text-[13px] font-bold text-slate-900 leading-snug">{c.name}</div>
                  {c.variantLabel && (
                    <div className="text-[11px] text-slate-500 font-medium leading-tight">{c.variantLabel}</div>
                  )}
                  {c.selectedModifiers?.length > 0 && (
                    <div className="text-[11px] text-slate-400 truncate leading-tight">
                      {c.selectedModifiers.map((m) => m.label).join(', ')}
                    </div>
                  )}
                  <div className="text-[12px] tabular-nums text-slate-400">{rupee(c.price + (c.modifierTotal || 0))} each</div>
                  {/* Per-item note (kitchen instructions) */}
                  {editingNoteLine === lineKey(c) ? (
                    <input
                      autoFocus
                      type="text"
                      value={c.instructions || ''}
                      onChange={(e) => setLineNote(c, e.target.value)}
                      onBlur={() => setEditingNoteLine(null)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); setEditingNoteLine(null); } }}
                      placeholder="Note e.g. no onion, less spicy"
                      maxLength={140}
                      className="mt-1 w-full text-[12px] px-2 py-1 rounded-md border border-slate-200 bg-white focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  ) : c.instructions ? (
                    <button
                      type="button"
                      onClick={() => setEditingNoteLine(lineKey(c))}
                      className="mt-0.5 max-w-full truncate text-left text-[11px] italic text-amber-700 hover:text-amber-800"
                      title="Edit note"
                    >
                      Note: {c.instructions}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditingNoteLine(lineKey(c))}
                      className="mt-0.5 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                    >
                      + Note
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => c.lineId ? decByLineId(c.lineId) : dec(c.menuItemId)}
                    className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 hover:bg-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    aria-label={`Decrease ${c.name}`}
                  >
                    <MinusIcon className="w-4 h-4" />
                  </button>
                  <span className="text-[13px] font-black tabular-nums text-slate-900 w-4 text-center">{c.quantity}</span>
                  <button
                    onClick={() => c.lineId ? incByLineId(c.lineId) : add({ _id: c.menuItemId, name: c.name, price: c.price })}
                    className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    aria-label={`Increase ${c.name}`}
                  >
                    <PlusIcon className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Auto-applied combos — stacked, not clearable (server re-computes) */}
          {autoCombo.appliedCombos.map((c) => (
            <div key={c.offerId} className="mx-3.5 mt-2 flex items-center gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2">
              <TagIcon className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="text-[12px] font-black text-emerald-800 truncate">
                {c.label}{c.sets > 1 ? ` ×${c.sets}` : ''}{c.discountAmount > 0 ? ` −₹${c.discountAmount}` : ''}
              </span>
            </div>
          ))}

          {/* Offer hint — shows selected offer label + savings, clearable */}
          {selectedOfferRow && (
            <div className="mx-3.5 mt-2 flex items-center justify-between gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <PercentIcon className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="text-[12px] font-black text-amber-800 truncate">
                  {selectedOfferRow.label}
                  {selectedOfferRow.discountPreview > 0 && ` −₹${selectedOfferRow.discountPreview}`}
                </span>
              </div>
              <button
                onClick={() => setSelectedOfferId(null)}
                className="shrink-0 text-amber-500 hover:text-amber-700 p-1 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                aria-label="Clear offer"
              >
                <XIcon className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Add charge panel */}
          <div className="px-3.5 pt-2">
            {!showChargePanel ? (
              <button
                onClick={() => setShowChargePanel(true)}
                className="flex items-center gap-1.5 text-[13px] font-semibold text-blue-600 border border-blue-200 rounded-lg px-3 py-1.5 bg-blue-50 w-full justify-center hover:bg-blue-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
              >
                <PlusIcon className="w-3.5 h-3.5" />
                Add charge
              </button>
            ) : (
              <div className="border border-slate-200 rounded-xl p-2 bg-slate-50">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                    Add charge
                  </span>
                  <button
                    onClick={() => setShowChargePanel(false)}
                    className="p-1.5 rounded text-slate-400 hover:text-slate-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    aria-label="Close charge panel"
                  >
                    <XIcon className="w-4 h-4" />
                  </button>
                </div>
                {presetCharges
                  .filter((p) => p.enabled !== false && (p.autoApplyTo || 'none') === 'none')
                  .map((p, i) => (
                    <button
                      key={i}
                      onClick={() => addPresetCharge(p)}
                      className="w-full text-left text-sm px-2 py-1.5 rounded-lg hover:bg-blue-50 flex justify-between items-center mb-1 text-slate-700"
                    >
                      <span className="font-medium">{p.name}</span>
                      <span className="text-slate-400 text-xs">
                        {p.type === 'percent' ? `${p.value}%` : rupee(p.value)}
                      </span>
                    </button>
                  ))}
                <div className="flex gap-1.5 mt-1">
                  <input
                    className="flex-1 min-w-0 border border-slate-200 rounded-lg px-2 py-1 text-sm text-slate-800 outline-none"
                    placeholder="Name"
                    value={adHocName}
                    onChange={(e) => setAdHocName(e.target.value)}
                  />
                  <input
                    className="w-20 min-w-0 shrink-0 border border-slate-200 rounded-lg px-2 py-1 text-sm text-slate-800 outline-none"
                    placeholder="Amt"
                    type="number"
                    value={adHocAmount}
                    onChange={(e) => setAdHocAmount(e.target.value)}
                  />
                  <button
                    onClick={addAdHocCharge}
                    className="bg-blue-600 text-white rounded-lg px-2 py-2 hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    aria-label="Add ad-hoc charge"
                  >
                    <PlusIcon className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Added charges */}
          {charges.length > 0 && (
            <div className="px-3.5 mt-2 space-y-1">
              {charges.map((c, i) => (
                <div key={i} className="flex items-center justify-between text-sm text-slate-600">
                  <span>{c.name}</span>
                  <div className="flex items-center gap-1">
                    <span className="font-semibold text-slate-800">{rupee(c.amount)}</span>
                    <button
                      onClick={() => removeCharge(i)}
                      className="text-slate-400 hover:text-red-500"
                      aria-label={`Remove charge ${c.name}`}
                    >
                      <XIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── Counter upsell strip — just above Dine-in/Takeaway + total ── */}
          {!isDelivery && upsellSuggestions.length > 0 && (
            <div
              data-testid="upsell-strip-desktop"
              className="mx-3.5 mb-2 rounded-xl border border-amber-200 bg-amber-50 overflow-hidden"
            >
              {/* Strip header */}
              <div className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-100 border-b border-amber-200">
                <SparkleIcon className="w-3 h-3 text-amber-600 shrink-0" />
                <span className="text-[10px] font-black text-amber-800 uppercase tracking-wider leading-none">
                  Suggest to customer
                </span>
              </div>
              {/* Suggestion rows */}
              {upsellSuggestions.map((s, idx) => (
                <div
                  key={s.menuItemId}
                  className={`flex items-center gap-2 px-2.5 py-2 ${
                    idx < upsellSuggestions.length - 1 ? 'border-b border-amber-100' : ''
                  }`}
                >
                  {/* Thumb: image or amber colour block */}
                  <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 bg-amber-200 flex items-center justify-center">
                    {s.imageUrl ? (
                      <img
                        src={s.imageUrl}
                        alt={s.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImgPlaceholderIcon className="w-4 h-4 text-amber-500" />
                    )}
                  </div>
                  {/* Name + price */}
                  <div className="flex-1 min-w-0">
                    <div className="text-[12px] font-bold text-slate-900 line-clamp-2 break-words leading-tight" title={s.name}>
                      {s.name}
                    </div>
                    <div className="text-[11px] font-black text-amber-700 leading-tight">
                      + ₹{Math.round(Number(s.price) || 0)}
                    </div>
                  </div>
                  {/* Add button */}
                  <button
                    aria-label={`Add ${s.name}`}
                    onClick={() => {
                      const menuItem = menuById.get(String(s.menuItemId));
                      add(menuItem || { _id: s.menuItemId, name: s.name, price: s.price });
                      trackUpsell(restaurantId, {
                        type: 'accepted',
                        triggerItemId: lastCartItemId,
                        suggestedItemId: String(s.menuItemId),
                        source: 'pairing',
                      });
                    }}
                    className="w-9 h-9 rounded-lg bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                    style={{ minHeight: 40, minWidth: 36 }}
                  >
                    <PlusIcon className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Footer: toggle + total + action buttons */}
          <div className="px-3.5 pb-3 pt-2 border-t border-slate-100 shrink-0 mt-2">
            {/* Dine-in / Takeaway / Delivery toggle (delivery form lives in the scroll area above) */}
            {showToggle && !isNarrow && modeToggle}

            {/* Tax split, then total */}
            {cartGst && (
              <div className="mb-1.5 space-y-0.5 text-[12px] text-slate-500">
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
            <div className="flex justify-between items-baseline mb-2.5">
              <span className="text-[13px] text-slate-500 font-medium">Total</span>
              <span className="text-[19px] font-black tabular-nums text-slate-900">{rupee(payableTotal)}</span>
            </div>

            {isAddRound ? (
              /* ── Flash POS add-round footer: one action, no payment ── */
              <button
                onClick={punch}
                disabled={placing || cart.length === 0}
                className="w-full bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                style={{ minHeight: 48 }}
                aria-label={addRoundLabel}
              >
                <CheckIcon className="w-4 h-4" />
                {placing ? 'Adding…' : addRoundLabel}
              </button>
            ) : !target.tableId ? (
              /* ── Counter footer: Skip KOT + Pay now (primary) + Continue order (secondary) ── */
              <>
                {/* Skip KOT toggle — ui-ux-pro-max: visible label, checkbox role, ≥44px row */}
                <label
                  className="flex items-center gap-2 mb-2.5 cursor-pointer select-none"
                  style={{ minHeight: 36 }}
                >
                  <input
                    type="checkbox"
                    className="w-4 h-4 accent-amber-500 cursor-pointer"
                    checked={skipKot}
                    onChange={(e) => setSkipKot(e.target.checked)}
                    aria-label="Skip KOT"
                  />
                  <span className="text-[13px] font-semibold text-slate-700">Skip KOT</span>
                </label>

                {/* Primary: Pay now (settle at punch) */}
                <button
                  onClick={() => {
                    if (cart.length === 0) return;
                    setShowSettleSheet(true);
                  }}
                  disabled={placing || cart.length === 0}
                  className="w-full mb-2 bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                  style={{ minHeight: 48 }}
                  aria-label="Pay now"
                >
                  <CheckIcon className="w-4 h-4" />
                  {placing ? 'Punching…' : 'Pay now'}
                </button>

                {/* Secondary row: Hold + Continue order (open tab, pay later) */}
                <div className="flex gap-2">
                  <button
                    onClick={hold}
                    className="flex-none bg-white border border-slate-200 text-slate-900 rounded-xl px-3.5 py-2.5 text-[13px] font-black hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    style={{ minHeight: 44 }}
                    aria-label="Hold order"
                  >
                    Hold
                  </button>
                  <button
                    onClick={punch}
                    disabled={placing || cart.length === 0}
                    className="flex-1 bg-white border border-slate-200 disabled:opacity-50 text-slate-700 rounded-xl py-2.5 text-[13px] font-black hover:bg-slate-50 transition-colors"
                    style={{ minHeight: 44 }}
                    aria-label="Continue order"
                  >
                    Continue order
                  </button>
                </div>
                {cart.length > 0 && (
                  <button
                    onClick={() => setBogusOpen(true)}
                    className="w-full mt-2 border border-amber-300 bg-amber-50 text-amber-700 rounded-xl py-2.5 text-[13px] font-black hover:bg-amber-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                    style={{ minHeight: 44 }}
                    aria-label="Bogus punch — internal, not a sale"
                  >
                    Bogus punch
                  </button>
                )}
              </>
            ) : (
              /* ── Dine-in footer: Skip KOT + Hold + Punch ── */
              <>
                {/* Skip KOT — a per-order choice on a table punch too, not just at
                    the counter. Same control and wording as the counter footer
                    below: one screen must not offer the same switch under two
                    different names. */}
                <label
                  className="flex items-center gap-2 mb-2.5 cursor-pointer select-none"
                  style={{ minHeight: 36 }}
                >
                  <input
                    type="checkbox"
                    className="w-4 h-4 accent-amber-500 cursor-pointer"
                    checked={skipKot}
                    onChange={(e) => setSkipKot(e.target.checked)}
                    aria-label="Skip KOT"
                  />
                  <span className="text-[13px] font-semibold text-slate-700">Skip KOT</span>
                </label>
                <div className="flex gap-2">
                  <button
                    onClick={hold}
                    className="flex-none bg-white border border-slate-200 text-slate-900 rounded-xl px-3.5 py-3 text-[14px] font-black hover:bg-slate-50 transition-colors"
                    aria-label="Hold order"
                  >
                    Hold
                  </button>
                  <button
                    onClick={punch}
                    disabled={placing || cart.length === 0}
                    className="flex-1 bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    aria-label="Punch order"
                  >
                    <CheckIcon className="w-4 h-4" />
                    {placing ? 'Punching…' : 'Punch'}
                  </button>
                </div>
                {cart.length > 0 && (
                  <button
                    onClick={() => setBogusOpen(true)}
                    className="w-full mt-2 border border-amber-300 bg-amber-50 text-amber-700 rounded-xl py-2.5 text-[13px] font-black hover:bg-amber-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                    style={{ minHeight: 44 }}
                    aria-label="Bogus punch — internal, not a sale"
                  >
                    Bogus punch
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── E9: Narrow-only sticky cart footer trigger (hidden on md+) ── */}
      <div
        data-testid="cart-footer-trigger"
        className="md:hidden shrink-0 bg-[#f6f6f4] px-3.5 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        <button
          onClick={() => setShowCartSheet(true)}
          aria-label="Open cart"
          className="w-full flex items-center gap-3 rounded-[18px] bg-gradient-to-b from-blue-600 to-blue-700 text-white pl-4 pr-2 h-[58px] shadow-[0_16px_32px_-12px_rgba(37,99,235,0.55)] active:scale-[0.99] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50"
        >
          {cart.length > 0 && (
            <span className="flex-none rounded-[10px] bg-white/20 px-2.5 py-1 text-[13px] font-black tabular-nums">{cart.length}</span>
          )}
          <span className="flex-1 min-w-0 text-left">
            <b className="block text-[17px] font-black tabular-nums leading-none">{rupee(payableTotal)}</b>
            <span className="text-[11px] text-white/60">{target.label ? `${target.label} · ` : ''}{cart.length} item{cart.length !== 1 ? 's' : ''}</span>
          </span>
          <span className="flex-none flex items-center gap-1.5 rounded-[13px] bg-white text-blue-700 h-[42px] px-4 text-[14px] font-black">
            View cart
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} aria-hidden="true"><path strokeLinecap="round" d="M9 6l6 6-6 6" /></svg>
          </span>
        </button>
      </div>

      {/* ── E9: Narrow cart slide-up sheet ── */}
      {showCartSheet && (
        <div className="md:hidden fixed inset-0 z-40 flex flex-col justify-end">
          {/* Scrim */}
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => setShowCartSheet(false)}
            aria-hidden="true"
          />
          {/* Sheet */}
          <div className="relative bg-white rounded-t-[28px] flex flex-col max-h-[85dvh] overflow-hidden z-10">
            {/* Grab handle */}
            <div className="pt-2.5 pb-0.5 flex justify-center shrink-0"><span className="h-1.5 w-10 rounded-full bg-gray-200" aria-hidden="true" /></div>
            {/* Header */}
            <div className="px-4 pt-1.5 pb-2.5 border-b border-slate-100 flex items-center justify-between shrink-0">
              <span className="text-[14px] font-black text-slate-900">
                Order · {punchDestination}
              </span>
              <button
                onClick={() => setShowCartSheet(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                aria-label="Close cart"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Cart lines */}
            <div className="flex-1 overflow-y-auto px-3.5 py-2">
              {isDelivery && deliverySummary}
              {cart.length === 0 && (
                <div className="text-sm text-slate-400 pt-2">Tap items to add…</div>
              )}
              {cart.map((c) => (
                <div
                  key={c.lineId ?? c.menuItemId}
                  className="flex items-center justify-between py-2 border-b border-slate-100"
                >
                  <div className="min-w-0 flex-1 pr-2">
                    <div className="text-[13px] font-bold text-slate-900 leading-snug">{c.name}</div>
                    {c.variantLabel && (
                      <div className="text-[11px] text-slate-500 font-medium leading-tight">{c.variantLabel}</div>
                    )}
                    {c.selectedModifiers?.length > 0 && (
                      <div className="text-[11px] text-slate-400 truncate leading-tight">
                        {c.selectedModifiers.map((m) => m.label).join(', ')}
                      </div>
                    )}
                    <div className="text-[12px] tabular-nums text-slate-400">{rupee(c.price + (c.modifierTotal || 0))} each</div>
                    {/* Per-item note. The sheet's cart line is a near-copy of the
                        desktop one and this block was simply never carried over,
                        so on a phone or tablet there was no way to tell the
                        kitchen "no onion" at all. */}
                    {editingNoteLine === lineKey(c) ? (
                      <input
                        autoFocus
                        type="text"
                        value={c.instructions || ''}
                        onChange={(e) => setLineNote(c, e.target.value)}
                        onBlur={() => setEditingNoteLine(null)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); setEditingNoteLine(null); } }}
                        placeholder="Note e.g. no onion, less spicy"
                        maxLength={140}
                        className="mt-1 w-full text-[12px] px-2 py-1 rounded-md border border-slate-200 bg-white focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      />
                    ) : c.instructions ? (
                      <button
                        type="button"
                        onClick={() => setEditingNoteLine(lineKey(c))}
                        className="mt-0.5 max-w-full truncate text-left text-[11px] italic text-amber-700 hover:text-amber-800"
                        title="Edit note"
                      >
                        Note: {c.instructions}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingNoteLine(lineKey(c))}
                        className="mt-0.5 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                      >
                        + Note
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => c.lineId ? decByLineId(c.lineId) : dec(c.menuItemId)}
                      className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 hover:bg-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                      aria-label={`Decrease ${c.name}`}
                    >
                      <MinusIcon className="w-4 h-4" />
                    </button>
                    <span className="text-[13px] font-black tabular-nums text-slate-900 w-4 text-center">{c.quantity}</span>
                    <button
                      onClick={() => c.lineId ? incByLineId(c.lineId) : add({ _id: c.menuItemId, name: c.name, price: c.price })}
                      className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                      aria-label={`Increase ${c.name}`}
                    >
                      <PlusIcon className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Auto-applied combos — mobile sheet */}
            {autoCombo.appliedCombos.map((c) => (
              <div key={c.offerId} className="mx-3.5 mb-0.5 flex items-center gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2">
                <TagIcon className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="text-[12px] font-black text-emerald-800 truncate">
                  {c.label}{c.sets > 1 ? ` ×${c.sets}` : ''}{c.discountAmount > 0 ? ` −₹${c.discountAmount}` : ''}
                </span>
              </div>
            ))}

            {/* Offer hint — mobile sheet */}
            {selectedOfferRow && (
              <div className="mx-3.5 mb-0.5 flex items-center justify-between gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <PercentIcon className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="text-[12px] font-black text-amber-800 truncate">
                    {selectedOfferRow.label}
                    {selectedOfferRow.discountPreview > 0 && ` −₹${selectedOfferRow.discountPreview}`}
                  </span>
                </div>
                <button
                  onClick={() => setSelectedOfferId(null)}
                  className="shrink-0 text-amber-500 hover:text-amber-700 p-1 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                  aria-label="Clear offer"
                >
                  <XIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* ── Counter upsell strip (mobile sheet) — same strip, above footer ── */}
            {!isDelivery && upsellSuggestions.length > 0 && (
              <div
                data-testid="upsell-strip-mobile"
                className="mx-3.5 mb-2 rounded-xl border border-amber-200 bg-amber-50 overflow-hidden"
              >
                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-100 border-b border-amber-200">
                  <SparkleIcon className="w-3 h-3 text-amber-600 shrink-0" />
                  <span className="text-[10px] font-black text-amber-800 uppercase tracking-wider leading-none">
                    Suggest to customer
                  </span>
                </div>
                {upsellSuggestions.map((s, idx) => (
                  <div
                    key={s.menuItemId}
                    className={`flex items-center gap-2 px-2.5 py-2 ${
                      idx < upsellSuggestions.length - 1 ? 'border-b border-amber-100' : ''
                    }`}
                  >
                    <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 bg-amber-200 flex items-center justify-center">
                      {s.imageUrl ? (
                        <img src={s.imageUrl} alt={s.name} className="w-full h-full object-cover" />
                      ) : (
                        <ImgPlaceholderIcon className="w-4 h-4 text-amber-500" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[12px] font-bold text-slate-900 line-clamp-2 break-words leading-tight" title={s.name}>
                        {s.name}
                      </div>
                      <div className="text-[11px] font-black tabular-nums text-amber-700 leading-tight">
                        + ₹{Math.round(Number(s.price) || 0)}
                      </div>
                    </div>
                    <button
                      aria-label={`Add ${s.name}`}
                      onClick={() => {
                        const menuItem = menuById.get(String(s.menuItemId));
                        add(menuItem || { _id: s.menuItemId, name: s.name, price: s.price });
                        trackUpsell(restaurantId, {
                          type: 'accepted',
                          triggerItemId: lastCartItemId,
                          suggestedItemId: String(s.menuItemId),
                          source: 'pairing',
                        });
                      }}
                      className="w-9 h-9 rounded-lg bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                      style={{ minHeight: 40, minWidth: 36 }}
                    >
                      <PlusIcon className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Sheet footer: total + action buttons. The mode toggle is NOT here —
                it sits above the item grid so it can be set before punching. */}
            <div className="px-3.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-2 border-t border-slate-100 shrink-0">
              {cartGst && (
                <div className="mb-1.5 space-y-0.5 text-[12px] text-slate-500">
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
              <div className="flex justify-between items-baseline mb-2.5">
                <span className="text-[13px] text-slate-500 font-medium">Total</span>
                <span className="text-[19px] font-black tabular-nums text-slate-900">{rupee(payableTotal)}</span>
              </div>
              {isAddRound ? (
                /* ── Flash POS add-round footer (sheet): one action, no payment ── */
                <button
                  onClick={() => { punch(); setShowCartSheet(false); }}
                  disabled={placing || cart.length === 0}
                  className="w-full bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                  style={{ minHeight: 48 }}
                  aria-label={addRoundLabel}
                >
                  <CheckIcon className="w-4 h-4" />
                  {placing ? 'Adding…' : addRoundLabel}
                </button>
              ) : !target.tableId ? (
                /* ── Counter footer (sheet) ── */
                <>
                  <label
                    className="flex items-center gap-2 mb-2.5 cursor-pointer select-none"
                    style={{ minHeight: 36 }}
                  >
                    <input
                      type="checkbox"
                      className="w-4 h-4 accent-amber-500 cursor-pointer"
                      checked={skipKot}
                      onChange={(e) => setSkipKot(e.target.checked)}
                      aria-label="Skip KOT"
                    />
                    <span className="text-[13px] font-semibold text-slate-700">Skip KOT</span>
                  </label>
                  <button
                    onClick={() => {
                      if (cart.length === 0) return;
                      setShowCartSheet(false);
                      setShowSettleSheet(true);
                    }}
                    disabled={placing || cart.length === 0}
                    className="w-full mb-2 bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    style={{ minHeight: 48 }}
                    aria-label="Pay now"
                  >
                    <CheckIcon className="w-4 h-4" />
                    {placing ? 'Punching…' : 'Pay now'}
                  </button>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { hold(); setShowCartSheet(false); }}
                      className="flex-none bg-white border border-slate-200 text-slate-900 rounded-xl px-3.5 py-2.5 text-[13px] font-black hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                      style={{ minHeight: 44 }}
                      aria-label="Hold order"
                    >
                      Hold
                    </button>
                    <button
                      onClick={() => { punch(); setShowCartSheet(false); }}
                      disabled={placing || cart.length === 0}
                      className="flex-1 bg-white border border-slate-200 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 rounded-xl py-2.5 text-[13px] font-black hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                      style={{ minHeight: 44 }}
                      aria-label="Continue order"
                    >
                      Continue order
                    </button>
                  </div>
                  {cart.length > 0 && (
                    <button
                      onClick={() => { setShowCartSheet(false); setBogusOpen(true); }}
                      className="w-full mt-2 border border-amber-300 bg-amber-50 text-amber-700 rounded-xl py-2.5 text-[13px] font-black hover:bg-amber-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                      style={{ minHeight: 44 }}
                      aria-label="Bogus punch — internal, not a sale"
                    >
                      Bogus punch
                    </button>
                  )}
                </>
              ) : (
                /* ── Dine-in footer (sheet) ── */
                <>
                  <label
                    className="flex items-center gap-2 mb-2.5 cursor-pointer select-none"
                    style={{ minHeight: 36 }}
                  >
                    <input
                      type="checkbox"
                      className="w-4 h-4 accent-amber-500 cursor-pointer"
                      checked={skipKot}
                      onChange={(e) => setSkipKot(e.target.checked)}
                      aria-label="Skip KOT"
                    />
                    <span className="text-[13px] font-semibold text-slate-700">Skip KOT</span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { hold(); setShowCartSheet(false); }}
                      className="flex-none bg-white border border-slate-200 text-slate-900 rounded-xl px-3.5 py-3 text-[14px] font-black hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                      aria-label="Hold order"
                    >
                      Hold
                    </button>
                    <button
                      onClick={() => { punch(); setShowCartSheet(false); }}
                      disabled={placing || cart.length === 0}
                      className="flex-1 bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                      aria-label="Punch order"
                    >
                      <CheckIcon className="w-4 h-4" />
                      {placing ? 'Punching…' : 'Punch'}
                    </button>
                  </div>
                  {cart.length > 0 && (
                    <button
                      onClick={() => { setShowCartSheet(false); setBogusOpen(true); }}
                      className="w-full mt-2 border border-amber-300 bg-amber-50 text-amber-700 rounded-xl py-2.5 text-[13px] font-black hover:bg-amber-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                      style={{ minHeight: 44 }}
                      aria-label="Bogus punch — internal, not a sale"
                    >
                      Bogus punch
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Pay & punch SettleSheet (counter only) ── */}
      {showSettleSheet && !target.tableId && (
        <SettleSheet
          mode="cart"
          restaurantId={restaurantId}
          table={{ tableId: null, tableNumber: target.label || 'Counter' }}
          lineItems={cart.map((c) => ({ name: c.name, quantity: c.quantity, price: c.price + (c.modifierTotal || 0), taxExempt: c.taxExempt || c.isOpenItem || undefined }))}
          total={gstOnBase({
            subtotal: itemsTotal,
            exemptSubtotal: exemptItemsTotal,
            discount: comboDiscount,
            chargesTotal,
            gstRatePercent: restaurant?.settings?.gstRatePercent,
          })?.grandTotal ?? Math.max(0, total - comboDiscount)}
          appliedCombos={autoCombo.appliedCombos}
          discounts={discounts}
          upiId={upiId}
          offers={offers}
          offerId={selectedOfferId}
          customerName={customerName || undefined}
          customerPhone={customerPhone || undefined}
          ebillEnabled={restaurant?.settings?.whatsapp?.ebillEnabled ?? false}
          primaryLabel="Pay & punch"
          onConfirm={payAndPunch}
          onClose={() => setShowSettleSheet(false)}
        />
      )}

      {/* ── Variant + add-on picker sheet ── */}
      {pickerItem && (
        <ItemPickerSheet
          item={pickerItem}
          effectivePrice={effectivePrice(pickerItem)}
          zoneVariant={isZoneMenuItem(pickerItem) ? zoneVariant : null}
          channel={orderChannel}
          spotZone={spotZone}
          globalZoneCfg={globalZoneCfg}
          upsellItems={(upsellEnabled ? pickerItem.upsellItemIds || [] : [])
            .map((id) => menuById.get(String(id)))
            .filter((u) => u && u.isAvailable !== false)
            .map((u) => ({ _id: u._id, name: u.name, price: effectivePrice(u) }))}
          onAdd={(line, upsellPicks) => { addPickedLine(line); addUpsellPicks(upsellPicks); setPickerItem(null); }}
          onClose={() => setPickerItem(null)}
        />
      )}

      {/* ── Bogus punch (internal, ₹0, non-sale order) ── */}
      {bogusOpen && (
        <BogusPunchSheet
          rid={restaurantId}
          onCancel={() => setBogusOpen(false)}
          onConfirm={(internal) => { setBogusOpen(false); punchWithPayload({ internal }); }}
        />
      )}

      {/* ── Delivery details modal ── */}
      {deliveryModal}
      {takeawayOnlyModal}
      {openItemModal}
    </div>
  );
}
