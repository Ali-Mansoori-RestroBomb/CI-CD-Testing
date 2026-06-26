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

import { useState, useMemo, useEffect, useRef } from 'react';
import axios from '../../../api/axiosInstance.js';
import {
  PlusIcon,
  MinusIcon,
  CheckIcon,
  SearchIcon,
  StarIcon,
} from './spotIcons.jsx';
import SettleSheet from './SettleSheet.jsx';
import { evaluateOffers } from './offerEligibility.js';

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
  const [isTakeaway, setIsTakeaway] = useState(fastOrderMode === 'takeaway');
  const [placing, setPlacing] = useState(false);
  // Counter-only: skip KOT on this punch
  const [skipKot, setSkipKot] = useState(false);
  // Counter-only: Pay & punch settle sheet
  const [showSettleSheet, setShowSettleSheet] = useState(false);
  // E9: controls narrow-viewport slide-up cart sheet
  const [showCartSheet, setShowCartSheet] = useState(false);
  // Offers: the selected offer _id (sent in punch payload as offerId)
  const [selectedOfferId, setSelectedOfferId] = useState(null);

  /* ── refs ──────────────────────────────────────────────── */
  const searchRef = useRef(null);
  // Always holds the latest action callbacks + state the keydown handler needs,
  // so the handler registered once (no stale-closure bug on cart/customerName/etc.)
  const handlersRef = useRef({});

  /* ── derived ───────────────────────────────────────────── */
  const captureCustomer = restaurant?.settings?.fastPos?.captureCustomer !== false;

  // ── AC / non-AC zone pricing ─────────────────────────────
  // Mirror the customer PWA (MenuPage.getEffectivePrice): the selected spot's
  // isAc picks the matching priceVariant ('ac' / 'non_ac' | 'default'); falls
  // back to the base price when the item has no variants or no zone applies
  // (takeaway / counter). The server (createManualOrder) accepts any price that
  // matches the base or a priceVariant, and records variantKey/variantLabel.
  const priceZone = target?.isAc === true ? 'ac' : target?.isAc === false ? 'non_ac' : null;
  const menuById = useMemo(() => {
    const mp = new Map();
    (menu || []).forEach((m) => { if (m?._id != null) mp.set(m._id, m); });
    return mp;
  }, [menu]);
  // Favorites/recents may arrive without priceVariants — resolve to the full menu item.
  const fullItem = (item) => (item?.priceVariants ? item : (item?._id != null && menuById.get(item._id)) || item);
  const effectivePrice = (item) => {
    const m = fullItem(item);
    const pv = Array.isArray(m?.priceVariants) ? m.priceVariants : [];
    let zonePrice;
    if (!pv.length) {
      zonePrice = Number(m?.price) || 0;
    } else if (priceZone === 'ac') {
      const v = pv.find((x) => x?.key === 'ac');
      zonePrice = v?.price != null ? Number(v.price) : Number(m?.price) || 0;
    } else if (priceZone === 'non_ac') {
      const v = pv.find((x) => x?.key === 'non_ac' || x?.key === 'default');
      zonePrice = v?.price != null ? Number(v.price) : Number(m?.price) || 0;
    } else {
      zonePrice = Number(m?.price) || 0;
    }
    // Apply offerPrice when it is set and strictly below the zone price
    const op = m?.offerPrice != null ? Number(m.offerPrice) : null;
    if (op != null && op < zonePrice) return op;
    return zonePrice;
  };

  /** Returns the zone/base price BEFORE the happy-hour override — used for strikethrough display. */
  const baseDisplayPrice = (item) => {
    const m = fullItem(item);
    const pv = Array.isArray(m?.priceVariants) ? m.priceVariants : [];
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
  const zoneVariant = priceZone === 'ac' ? { key: 'ac', label: 'AC' }
    : priceZone === 'non_ac' ? { key: 'non_ac', label: 'Non-AC' }
    : null;

  const categories = useMemo(
    () => [
      'favorites',
      'all',
      ...(offers?.length ? ['offers'] : []),
      ...Array.from(new Set((menu || []).map((m) => m.category).filter(Boolean))),
    ],
    [menu, offers]
  );

  const shown = useMemo(() => {
    // Search overrides category
    if (q.trim()) {
      return (menu || []).filter(
        (m) =>
          m.isAvailable !== false &&
          m.name.toLowerCase().includes(q.trim().toLowerCase())
      );
    }
    let list;
    if (cat === 'favorites') list = favorites || [];
    else if (cat === 'all') list = menu || [];
    else list = (menu || []).filter((m) => m.category === cat);
    return list.filter((m) => m.isAvailable !== false);
  }, [cat, q, menu, favorites]);

  /* ── keyboard fast-keys (E4) ──────────────────────────── */
  useEffect(() => {
    // Disable on touch devices
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return;

    function handleKey(e) {
      // Ignore when an editable element is focused
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      // Always read from ref so we use the latest closures (fresh cart, customerName, etc.)
      const h = handlersRef.current;
      const { key } = e;

      // Digit 1–9: check fastKeys override first, else use visible-item index
      if (/^[1-9]$/.test(key)) {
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

  /* ── cart helpers ──────────────────────────────────────── */
  const qtyOf = (id) => cart.find((c) => c.menuItemId === id)?.quantity || 0;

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
      const v = priceZone && pv.length ? zoneVariant : null;
      return [...c, {
        menuItemId: m._id,
        name: m.name,
        price: effectivePrice(m),
        quantity: 1,
        ...(v ? { variantKey: v.key, variantLabel: v.label } : {}),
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

  /* ── charge helpers ────────────────────────────────────── */
  const itemsTotal = cart.reduce((s, c) => s + c.price * c.quantity, 0);
  const chargesTotal = charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const total = itemsTotal + chargesTotal;

  // Evaluated offers for the current cart (pure, no side effects)
  const evaluatedOffers = useMemo(
    () =>
      (offers?.length
        ? evaluateOffers(
            offers,
            cart.map((c) => ({ menuItemId: c.menuItemId, price: c.price, quantity: c.quantity })),
            itemsTotal
          )
        : []),
    [offers, cart, itemsTotal]
  );

  // The currently-selected offer row (for cart hint display)
  const selectedOfferRow = selectedOfferId
    ? evaluatedOffers.find((r) => r.offerId === selectedOfferId) || null
    : null;
  // Net total shown in the cart footer = gross minus the selected offer's discount.
  // (The gross `total` is still passed to SettleSheet, which re-applies the offer itself.)
  const offerDiscount = selectedOfferRow?.discountPreview || 0;
  const netTotal = Math.max(0, total - offerDiscount);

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
  async function punchWithPayload({ paymentFields = {}, manualDiscount = null, overrideOfferId = null } = {}) {
    if (placing || cart.length === 0) return;
    setPlacing(true);
    try {
      const payload = {
        items: cart.map((c) => ({
          menuItemId: c.menuItemId,
          quantity: c.quantity,
          price: c.price,
          ...(c.variantKey ? { variantKey: c.variantKey, variantLabel: c.variantLabel } : {}),
        })),
      };
      // A Takeaway order is never tied to a spot — even if a spot was tapped, the
      // "Takeaway" toggle routes it to counter/takeaway (else it saves as dine-in
      // and shows under Dine-in in the Orders page).
      if (target.tableId && !isTakeaway) {
        payload.tableId = target.tableId;
      } else {
        payload.orderType = 'counter';
        payload.isTakeaway = isTakeaway;
        // skipKot flag — counter only
        if (skipKot) payload.skipKot = true;
        // payment (Pay & punch path)
        if (paymentFields.paymentMethod) payload.paymentMethod = paymentFields.paymentMethod;
        if (paymentFields.paymentSplits) payload.paymentSplits = paymentFields.paymentSplits;
        if (manualDiscount) payload.manualDiscount = manualDiscount;
      }
      // Offer selection (both spot + counter). OrderScreen has no manual-discount
      // UI, so this punch only carries offerId; the SettleSheet enforces XOR with
      // manual discount + loyalty, and the server rejects offer+discount together.
      // overrideOfferId: SettleSheet selected an offer (takes precedence over the
      // OrderScreen-level chip selection since SettleSheet enforces mutual exclusivity).
      const effectiveOfferId = overrideOfferId || selectedOfferId;
      if (effectiveOfferId) payload.offerId = effectiveOfferId;
      if (captureCustomer && customerName.trim())
        payload.customerName = customerName.trim();
      if (captureCustomer && customerPhone.trim())
        payload.customerPhone = customerPhone.trim();
      if (charges.length)
        payload.charges = charges.map((c) => ({ name: c.name, amount: c.amount }));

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
      onPunched?.(data);
    } catch (e) {
      alert(e?.response?.data?.error || 'Failed to punch order');
    } finally {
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

  // Sync the ref every render so the stable keydown handler always reads the
  // latest closures. add()/punch() close over fresh cart/customerName/etc. on
  // every render; by writing them here (after definition) the effect registered
  // once with [] deps will pick them up without a stale-closure bug.
  handlersRef.current = { shown, add, punch, onHold, onBack, fastOrderMode, fastKeys, menu, favorites };

  /* ── render ────────────────────────────────────────────── */
  const showToggle = fastOrderMode === 'both';

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* ── Top bar: back + spot label + search ── */}
      <div className="flex items-center gap-2 px-3.5 py-2 bg-white border-b border-slate-200 shrink-0">
        <button
          onClick={onBack}
          aria-label="Back"
          className="p-2 bg-slate-100 border border-slate-200 rounded-lg text-slate-800 hover:bg-slate-200 transition-colors"
        >
          <BackIcon className="w-4 h-4" />
        </button>
        <span className="text-[16px] font-black text-slate-900">
          {target.label || (target.tableId ? `Spot` : 'Counter')}
        </span>
        {/* Search */}
        <div className="ml-auto flex items-center gap-2 bg-slate-100 border border-slate-200 rounded-xl px-3 py-2 min-w-0 flex-1 max-w-xs">
          <SearchIcon className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={searchRef}
            className="flex-1 bg-transparent outline-none text-sm text-slate-800 placeholder-slate-400 min-w-0"
            placeholder="Search items… (/)"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search items"
          />
        </div>
      </div>

      {/* ── Customer capture row ── */}
      {captureCustomer && (
        <div className="flex gap-2 px-3.5 py-2 bg-white border-b border-slate-200 shrink-0">
          <input
            className="flex-1 h-11 border border-slate-200 rounded-lg px-3 text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-blue-400"
            placeholder="Customer name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            autoComplete="off"
            aria-label="Customer name"
          />
          <input
            className="flex-1 h-11 border border-slate-200 rounded-lg px-3 text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-blue-400"
            placeholder="Mobile number"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            inputMode="tel"
            autoComplete="off"
            aria-label="Mobile number"
          />
        </div>
      )}

      {/* ── Offers strip ── */}
      {offers && offers.length > 0 && (
        <div className="flex items-center gap-2 px-3.5 py-2 bg-amber-50 border-b border-amber-200 overflow-x-auto whitespace-nowrap shrink-0">
          <span className="flex items-center gap-1.5 text-amber-700 text-xs font-black shrink-0">
            <TagIcon className="w-3.5 h-3.5" />
            Offers:
          </span>
          {offers.map((o, i) => (
            <span
              key={i}
              className="flex-none bg-white border border-amber-300 text-amber-900 rounded-full px-3 py-1 text-xs font-black"
            >
              {o.name}
              {o.description ? ` · ${o.description}` : ''}
            </span>
          ))}
        </div>
      )}

      {/* ── Main body: item grid + cart ── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* ── Left: category bar + item grid + hint bar ── */}
        <div data-testid="item-pane" className="flex-[1.7] flex flex-col min-w-0 min-h-0 border-r border-slate-200">
          {/* Category bar — single horizontal-scroll row, never wraps */}
          <div className="bg-white border-b border-slate-200 shrink-0">
            <div
              className="overflow-x-auto whitespace-nowrap px-3.5 py-2 flex gap-2"
              role="list"
              aria-label="Categories"
            >
              {categories.map((c) => {
                const isActive = cat === c && !q.trim();
                const colour =
                  c === 'favorites' || c === 'all'
                    ? '#0f172a'
                    : c === 'offers'
                    ? '#d97706' /* amber-600 */
                    : catColour(c, categoryColors);
                return (
                  <button
                    key={c}
                    role="listitem"
                    onClick={() => { setCat(c); setQ(''); }}
                    className={`inline-flex items-center gap-1.5 shrink-0 rounded-full px-3 py-1.5 text-[13px] font-black transition-all ${
                      isActive
                        ? 'ring-2 ring-offset-1 shadow-sm'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{
                      backgroundColor: colour,
                      color: '#fff',
                      // ringColor is not a real CSS property — use boxShadow for coloured ring
                      ...(isActive ? { boxShadow: `0 0 0 2px #fff, 0 0 0 4px ${colour}` } : {}),
                    }}
                    aria-pressed={isActive}
                    aria-label={c === 'offers' ? 'Offers' : undefined}
                  >
                    {c === 'favorites' && <StarIcon className="w-3.5 h-3.5" />}
                    {c === 'offers' && <PercentIcon className="w-3.5 h-3.5" />}
                    {c === 'favorites' ? 'Faves' : c === 'all' ? 'All' : c === 'offers' ? 'Offers' : c}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Offer cards — rendered instead of item grid when cat === 'offers' */}
          {cat === 'offers' && !q.trim() && (
            <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-2.5">
              {evaluatedOffers.length === 0 && (
                <div className="text-sm text-slate-400 py-8 text-center">No offers</div>
              )}
              {evaluatedOffers.map((row) => {
                const isSelected = selectedOfferId === row.offerId;
                const isCombo = row.type === 'combo';
                // A combo is tappable whenever it is active (in-window) — tapping ADDS its
                // items, which is what makes it eligible. Non-combo offers need eligibility.
                const tappable = isCombo ? row.active : row.eligible;
                return (
                  <button
                    key={row.offerId}
                    onClick={() => {
                      if (!tappable) return;
                      if (isCombo && !isSelected) {
                        // Combo: add each comboItem × qty, then select (only when
                        // selecting — re-tapping to de-select must NOT re-add items)
                        const offerDef = (offers || []).find((o) => o._id === row.offerId);
                        if (offerDef?.comboItems?.length) {
                          offerDef.comboItems.forEach((ci) => {
                            const item = (menu || []).find((m) => String(m._id) === String(ci.itemId));
                            if (item) {
                              const qty = ci.qty || 1;
                              for (let q = 0; q < qty; q++) add(item);
                            }
                          });
                        }
                      }
                      setSelectedOfferId(isSelected ? null : row.offerId);
                    }}
                    disabled={!tappable}
                    className={`w-full text-left rounded-xl border px-4 py-3 transition-all ${
                      !tappable
                        ? 'opacity-40 border-slate-200 bg-white cursor-default'
                        : isSelected
                        ? 'border-amber-500 bg-amber-50 shadow-md ring-2 ring-amber-400 ring-offset-1'
                        : 'border-amber-200 bg-white hover:border-amber-400 hover:shadow-sm'
                    }`}
                    style={{ minHeight: 60 }}
                    aria-pressed={isSelected}
                    aria-label={row.label}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="text-[14px] font-extrabold text-slate-900 leading-tight">
                          {row.label}
                        </div>
                        {row.code && (
                          <div className="text-[12px] text-amber-700 font-mono mt-0.5">{row.code}</div>
                        )}
                      </div>
                      <div className="shrink-0 text-right">
                        {row.eligible ? (
                          <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-700 rounded-lg px-2.5 py-1 text-[12px] font-black">
                            {/* Rupee savings badge — inline SVG leaf/checkmark for elegance */}
                            <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            {row.discountPreview > 0 ? `Saves ₹${row.discountPreview}` : 'Applied'}
                          </span>
                        ) : isCombo && row.active ? (
                          <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-700 rounded-lg px-2.5 py-1 text-[12px] font-black">
                            Tap to add
                          </span>
                        ) : (
                          <span className="text-[12px] text-slate-400 font-medium">{row.reason}</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Item grid — 2 cols narrow → 3 md → 4 lg → 5 xl (more cols = squarer, denser tiles) */}
          {(cat !== 'offers' || q.trim()) && (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 content-start items-start auto-rows-max">
            {shown.length === 0 && (
              <div className="col-span-2 md:col-span-3 lg:col-span-4 xl:col-span-5 text-sm text-slate-400 py-8 text-center">
                No items
              </div>
            )}
            {shown.map((m, idx) => {
              const qty = qtyOf(m._id);
              const colour = catColour(m.category, categoryColors);
              const base = baseDisplayPrice(m);
              const effective = effectivePrice(m);
              const hasOffer = effective < base;
              return (
                <button
                  key={m._id}
                  onClick={() => add(m)}
                  className={`relative text-left bg-white rounded-xl overflow-hidden transition-all ${
                    qty
                      ? 'border-2 border-blue-600 shadow-md'
                      : 'border border-slate-200 hover:border-slate-300'
                  }`}
                  style={{ borderTopColor: colour, borderTopWidth: 4 }}
                  aria-label={`${m.name} — ${rupee(effective)}`}
                >
                  {/* Fast-key keycap (E4 wires the handler; render-only here) */}
                  {idx < 9 && (
                    <span
                      className="absolute top-1.5 left-1.5 z-10 bg-slate-900 text-white rounded-[5px] text-[11px] font-black leading-none px-1.5 py-[3px]"
                      style={{ fontFamily: 'monospace' }}
                      aria-hidden="true"
                    >
                      {idx + 1}
                    </span>
                  )}

                  {/* Qty badge OR veg dot — top-right */}
                  {qty > 0 ? (
                    <span className="absolute top-1.5 right-1.5 z-10 bg-blue-600 text-white rounded-full text-[11px] font-black min-w-[20px] h-5 flex items-center justify-center px-1">
                      {qty}
                    </span>
                  ) : m.isVeg ? (
                    <span
                      className="absolute top-2 right-2 z-10 w-3 h-3 rounded-full border-2 border-white"
                      style={{ backgroundColor: '#22c55e' }}
                      aria-label="Veg"
                    />
                  ) : null}

                  {/* Photo / colour tile — proper aspect ratio so dishes aren't cropped to a sliver */}
                  <div
                    className="aspect-[4/3] w-full flex items-center justify-center overflow-hidden"
                    style={
                      m.imageUrl
                        ? {
                            backgroundImage: `url(${m.imageUrl})`,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                          }
                        : {
                            background: `linear-gradient(135deg, ${colour}22, ${colour}44)`,
                          }
                    }
                  >
                    {!m.imageUrl && (
                      <svg
                        width="22"
                        height="22"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke={colour}
                        strokeWidth="1.6"
                        aria-hidden="true"
                      >
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <circle cx="9" cy="9" r="2" />
                        <path d="m21 15-5-5L5 21" />
                      </svg>
                    )}
                  </div>

                  {/* Info */}
                  <div className="p-2">
                    <div className="text-[13px] font-extrabold text-slate-900 leading-tight line-clamp-1">
                      {m.name}
                    </div>
                    <div className="text-[12px] text-slate-500 mt-0.5 flex items-center gap-1 flex-wrap">
                      {hasOffer ? (
                        <>
                          <span className="line-through text-slate-400 font-medium">{rupee(base)}</span>
                          <span className="font-black text-orange-600">{rupee(effective)}</span>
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
                        <span className="font-black text-slate-800">{rupee(base)}</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          )}

          {/* Shortcut hint bar */}
          <div className="bg-slate-900 text-slate-300 px-3.5 py-1.5 text-[12px] flex gap-4 flex-wrap shrink-0" style={{ fontFamily: 'monospace' }}>
            <span><b className="text-white">1–9</b> add</span>
            <span><b className="text-white">/</b> search</span>
            <span><b className="text-white">T</b> takeaway</span>
            <span><b className="text-white">H</b> hold</span>
            <span><b className="text-white">Enter</b> punch</span>
          </div>
        </div>

        {/* ── Right: cart sidebar — hidden on narrow, flex col on md+ (E9) ── */}
        <div
          data-testid="cart-sidebar"
          className="hidden md:flex w-[270px] shrink-0 bg-white flex-col min-h-0"
        >
          <div className="px-3.5 py-2.5 border-b border-slate-100 text-[14px] font-black text-slate-900 shrink-0">
            Order · {target.label || (target.tableId ? 'Spot' : 'Counter')}
          </div>

          {/* Cart lines */}
          <div className="flex-1 overflow-y-auto px-3.5 py-2">
            {cart.length === 0 && (
              <div className="text-sm text-slate-400 pt-2">Tap items to add…</div>
            )}
            {cart.map((c) => (
              <div
                key={c.menuItemId}
                className="flex items-center justify-between py-2 border-b border-slate-100"
              >
                <div>
                  <div className="text-[13px] font-bold text-slate-900">{c.name}</div>
                  <div className="text-[12px] text-slate-400">{rupee(c.price)}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => dec(c.menuItemId)}
                    className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 hover:bg-slate-200"
                    aria-label={`Decrease ${c.name}`}
                  >
                    <MinusIcon className="w-4 h-4" />
                  </button>
                  <span className="text-[13px] font-black text-slate-900 w-4 text-center">{c.quantity}</span>
                  <button
                    onClick={() => add({ _id: c.menuItemId, name: c.name, price: c.price })}
                    className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center hover:bg-blue-700"
                    aria-label={`Increase ${c.name}`}
                  >
                    <PlusIcon className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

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
                className="shrink-0 text-amber-500 hover:text-amber-700 p-1 rounded transition-colors"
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
                className="flex items-center gap-1.5 text-[13px] font-semibold text-blue-600 border border-blue-200 rounded-lg px-3 py-1.5 bg-blue-50 w-full justify-center hover:bg-blue-100 transition-colors"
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
                    className="text-slate-400 hover:text-slate-600"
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
                    className="flex-1 border border-slate-200 rounded-lg px-2 py-1 text-sm text-slate-800 outline-none"
                    placeholder="Name"
                    value={adHocName}
                    onChange={(e) => setAdHocName(e.target.value)}
                  />
                  <input
                    className="w-16 border border-slate-200 rounded-lg px-2 py-1 text-sm text-slate-800 outline-none"
                    placeholder="Amt"
                    type="number"
                    value={adHocAmount}
                    onChange={(e) => setAdHocAmount(e.target.value)}
                  />
                  <button
                    onClick={addAdHocCharge}
                    className="bg-blue-600 text-white rounded-lg px-2 py-1"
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

          {/* Footer: toggle + total + action buttons */}
          <div className="px-3.5 pb-3 pt-2 border-t border-slate-100 shrink-0 mt-2">
            {/* Dine-in / Takeaway toggle */}
            {showToggle && (
              <div className="flex bg-slate-100 rounded-xl p-[3px] mb-2.5">
                <button
                  onClick={() => setIsTakeaway(false)}
                  className={`flex-1 rounded-[9px] py-2 text-[13px] font-black transition-colors ${
                    !isTakeaway ? 'bg-slate-900 text-white shadow-sm' : 'bg-transparent text-slate-500'
                  }`}
                  aria-pressed={!isTakeaway}
                >
                  Dine-in
                </button>
                <button
                  onClick={() => setIsTakeaway(true)}
                  className={`flex-1 rounded-[9px] py-2 text-[13px] font-black transition-colors ${
                    isTakeaway ? 'bg-slate-900 text-white shadow-sm' : 'bg-transparent text-slate-500'
                  }`}
                  aria-pressed={isTakeaway}
                >
                  Takeaway
                </button>
              </div>
            )}

            {/* Total */}
            <div className="flex justify-between items-baseline mb-2.5">
              <span className="text-[13px] text-slate-500 font-medium">Total</span>
              <span className="text-[19px] font-black text-slate-900">{rupee(netTotal)}</span>
            </div>

            {!target.tableId ? (
              /* ── Counter footer: Skip KOT + Pay & punch (primary) + Punch pay-later (secondary) ── */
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

                {/* Primary: Pay & punch */}
                <button
                  onClick={() => {
                    if (cart.length === 0) return;
                    setShowSettleSheet(true);
                  }}
                  disabled={placing || cart.length === 0}
                  className="w-full mb-2 bg-blue-600 disabled:opacity-50 text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors"
                  style={{ minHeight: 48 }}
                  aria-label="Pay & punch"
                >
                  <CheckIcon className="w-4 h-4" />
                  {placing ? 'Punching…' : 'Pay & punch'}
                </button>

                {/* Secondary row: Hold + Punch pay-later */}
                <div className="flex gap-2">
                  <button
                    onClick={hold}
                    className="flex-none bg-white border border-slate-200 text-slate-900 rounded-xl px-3.5 py-2.5 text-[13px] font-black hover:bg-slate-50 transition-colors"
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
                    aria-label="Punch (pay later)"
                  >
                    Punch (pay later)
                  </button>
                </div>
              </>
            ) : (
              /* ── Dine-in footer: Hold + Punch (unchanged) ── */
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
                  className="flex-1 bg-blue-600 disabled:opacity-50 text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors"
                  aria-label="Punch order"
                >
                  <CheckIcon className="w-4 h-4" />
                  {placing ? 'Punching…' : 'Punch'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── E9: Narrow-only sticky cart footer trigger (hidden on md+) ── */}
      <div
        data-testid="cart-footer-trigger"
        className="md:hidden shrink-0 bg-white border-t border-slate-200 px-3.5 py-2.5 flex items-center gap-3"
      >
        <div className="flex-1 min-w-0">
          <span className="text-[13px] text-slate-500 font-medium">Total</span>
          <span className="ml-2 text-[17px] font-black text-slate-900">{rupee(netTotal)}</span>
          {cart.length > 0 && (
            <span className="ml-2 text-[12px] text-slate-400">{cart.length} item{cart.length !== 1 ? 's' : ''}</span>
          )}
        </div>
        <button
          onClick={() => setShowCartSheet(true)}
          className="flex-none bg-blue-600 text-white rounded-xl px-4 py-2.5 text-[14px] font-black hover:bg-blue-700 transition-colors"
          aria-label="Open cart"
        >
          Cart {cart.length > 0 && `(${cart.length})`}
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
          <div className="relative bg-white rounded-t-2xl flex flex-col max-h-[80dvh] overflow-hidden z-10">
            {/* Sheet handle + header */}
            <div className="px-3.5 pt-3 pb-2.5 border-b border-slate-100 flex items-center justify-between shrink-0">
              <span className="text-[14px] font-black text-slate-900">
                Order · {target.label || (target.tableId ? 'Spot' : 'Counter')}
              </span>
              <button
                onClick={() => setShowCartSheet(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                aria-label="Close cart"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Cart lines */}
            <div className="flex-1 overflow-y-auto px-3.5 py-2">
              {cart.length === 0 && (
                <div className="text-sm text-slate-400 pt-2">Tap items to add…</div>
              )}
              {cart.map((c) => (
                <div
                  key={c.menuItemId}
                  className="flex items-center justify-between py-2 border-b border-slate-100"
                >
                  <div>
                    <div className="text-[13px] font-bold text-slate-900">{c.name}</div>
                    <div className="text-[12px] text-slate-400">{rupee(c.price)}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => dec(c.menuItemId)}
                      className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 hover:bg-slate-200"
                      aria-label={`Decrease ${c.name}`}
                    >
                      <MinusIcon className="w-4 h-4" />
                    </button>
                    <span className="text-[13px] font-black text-slate-900 w-4 text-center">{c.quantity}</span>
                    <button
                      onClick={() => add({ _id: c.menuItemId, name: c.name, price: c.price })}
                      className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center hover:bg-blue-700"
                      aria-label={`Increase ${c.name}`}
                    >
                      <PlusIcon className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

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
                  className="shrink-0 text-amber-500 hover:text-amber-700 p-1 rounded transition-colors"
                  aria-label="Clear offer"
                >
                  <XIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Sheet footer: total + Dine-in/Takeaway + action buttons */}
            <div className="px-3.5 pb-5 pt-2 border-t border-slate-100 shrink-0">
              {showToggle && (
                <div className="flex bg-slate-100 rounded-xl p-[3px] mb-2.5">
                  <button
                    onClick={() => setIsTakeaway(false)}
                    className={`flex-1 rounded-[9px] py-2 text-[13px] font-black transition-colors ${
                      !isTakeaway ? 'bg-slate-900 text-white shadow-sm' : 'bg-transparent text-slate-500'
                    }`}
                    aria-pressed={!isTakeaway}
                  >
                    Dine-in
                  </button>
                  <button
                    onClick={() => setIsTakeaway(true)}
                    className={`flex-1 rounded-[9px] py-2 text-[13px] font-black transition-colors ${
                      isTakeaway ? 'bg-slate-900 text-white shadow-sm' : 'bg-transparent text-slate-500'
                    }`}
                    aria-pressed={isTakeaway}
                  >
                    Takeaway
                  </button>
                </div>
              )}
              <div className="flex justify-between items-baseline mb-2.5">
                <span className="text-[13px] text-slate-500 font-medium">Total</span>
                <span className="text-[19px] font-black text-slate-900">{rupee(netTotal)}</span>
              </div>
              {!target.tableId ? (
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
                    className="w-full mb-2 bg-blue-600 disabled:opacity-50 text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors"
                    style={{ minHeight: 48 }}
                    aria-label="Pay & punch"
                  >
                    <CheckIcon className="w-4 h-4" />
                    {placing ? 'Punching…' : 'Pay & punch'}
                  </button>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { hold(); setShowCartSheet(false); }}
                      className="flex-none bg-white border border-slate-200 text-slate-900 rounded-xl px-3.5 py-2.5 text-[13px] font-black hover:bg-slate-50 transition-colors"
                      style={{ minHeight: 44 }}
                      aria-label="Hold order"
                    >
                      Hold
                    </button>
                    <button
                      onClick={() => { punch(); setShowCartSheet(false); }}
                      disabled={placing || cart.length === 0}
                      className="flex-1 bg-white border border-slate-200 disabled:opacity-50 text-slate-700 rounded-xl py-2.5 text-[13px] font-black hover:bg-slate-50 transition-colors"
                      style={{ minHeight: 44 }}
                      aria-label="Punch (pay later)"
                    >
                      Punch (pay later)
                    </button>
                  </div>
                </>
              ) : (
                /* ── Dine-in footer (sheet) ── */
                <div className="flex gap-2">
                  <button
                    onClick={() => { hold(); setShowCartSheet(false); }}
                    className="flex-none bg-white border border-slate-200 text-slate-900 rounded-xl px-3.5 py-3 text-[14px] font-black hover:bg-slate-50 transition-colors"
                    aria-label="Hold order"
                  >
                    Hold
                  </button>
                  <button
                    onClick={() => { punch(); setShowCartSheet(false); }}
                    disabled={placing || cart.length === 0}
                    className="flex-1 bg-blue-600 disabled:opacity-50 text-white rounded-xl py-3 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors"
                    aria-label="Punch order"
                  >
                    <CheckIcon className="w-4 h-4" />
                    {placing ? 'Punching…' : 'Punch'}
                  </button>
                </div>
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
          lineItems={cart.map((c) => ({ name: c.name, quantity: c.quantity, price: c.price }))}
          total={total}
          discounts={discounts}
          upiId={upiId}
          offers={offers}
          offerId={selectedOfferId}
          primaryLabel="Pay & punch"
          onConfirm={payAndPunch}
          onClose={() => setShowSettleSheet(false)}
        />
      )}
    </div>
  );
}
