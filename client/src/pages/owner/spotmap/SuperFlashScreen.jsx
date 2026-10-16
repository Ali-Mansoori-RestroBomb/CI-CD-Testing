// client/src/pages/owner/spotmap/SuperFlashScreen.jsx
//
// Owns cart state + the persistent cart / Pay handoff for Super Flash POS.
// SuperFlashHome (the grid) is presentational; this is where punching happens,
// mirroring OrderScreen's punchWithPayload/payAndPunch (OrderScreen.jsx:1030-1109)
// exactly — same POST /orders/manual shape, same single atomic call.
import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import axios from '../../../api/axiosInstance.js';
import SuperFlashHome from './SuperFlashHome.jsx';
import SignedInAvatar from '../../../components/ui/SignedInAvatar.jsx';
import SettleSheet from './SettleSheet.jsx';
import { getDeviceId } from '../../../services/offlineDevice.js';
import useCartHandoff from '../../../hooks/useCartHandoff.js';
import { CART_SURFACES } from '../../../services/cartHandoff.js';
import { evaluateOffers } from './offerEligibility.js';
import { resolveAutoCombos } from './autoCombos.js';
import { gstOnBase } from '../../../utils/orderBill.js';
import { fastPayMethods, nextArmedMethod, resolvePayAction } from './fastPay.js';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

const METHOD_LABEL = { cash: 'Cash', upi: 'UPI' };

/**
 * The Cash / UPI chips (flags.fastPayChips). Tapping one ARMS it; Pay confirms.
 * Rendered in both footers from one component so the desktop sidebar and the
 * mobile bar cannot drift — the two Pay buttons already had to be kept in step
 * by hand, and a chip row that armed on one and not the other would settle a
 * bill by the wrong method depending on the width of the screen.
 */
function FastPayChips({ methods, armed, onArm, disabled, size = 'md' }) {
  if (!methods.length) return null;
  const pad = size === 'sm' ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-sm';
  return (
    <div className="flex gap-2" role="group" aria-label="Payment method">
      {methods.map((m) => {
        const on = armed === m;
        return (
          <button
            key={m}
            type="button"
            onClick={() => onArm(nextArmedMethod(armed, m))}
            disabled={disabled}
            aria-pressed={on}
            className={`flex-1 rounded-xl font-extrabold transition active:scale-[0.99] motion-reduce:transition-none disabled:opacity-50 disabled:cursor-not-allowed ${pad} ${
              on
                ? 'bg-slate-900 text-white shadow-md'
                : 'border border-slate-200 bg-white text-slate-700 hover:border-slate-300'
            }`}
          >
            {METHOD_LABEL[m] || m}
          </button>
        );
      })}
    </div>
  );
}

function BackIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

function PlusIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function XIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function MinusIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14" />
    </svg>
  );
}

function FullScreenIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
      <path d="M3 16v3a2 2 0 0 0 2 2h3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

/**
 * One cart line, with decrement/remove controls — used by both the desktop
 * sidebar and the mobile cart-review panel below (Important #3: re-tapping a
 * card with options opens the picker and APPENDS another line rather than
 * editing the existing one, and until now there was no other way to correct
 * a wrong pick short of abandoning the whole cart via Back).
 */
function CartLineRow({ c, onDec, onRemove, isEditingNote, onStartEditNote, onChangeNote, onStopEditNote }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="text-sm text-slate-700 break-words">{c.name} ×{c.quantity}</div>
        {c.variantLabel && <div className="text-[11px] text-slate-400 truncate">{c.variantLabel}</div>}
        {/* Per-item kitchen note — mirrors OrderScreen.jsx's own "+ Note"
            inline-edit pattern exactly (same placeholder, same 140-char cap). */}
        {isEditingNote ? (
          <input
            autoFocus
            type="text"
            value={c.instructions || ''}
            onChange={(e) => onChangeNote(e.target.value)}
            onBlur={onStopEditNote}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); onStopEditNote(); } }}
            placeholder="Note e.g. no onion, less spicy"
            maxLength={140}
            className="mt-1 w-full text-[12px] px-2 py-1 rounded-md border border-slate-200 bg-white focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        ) : c.instructions ? (
          <button
            type="button"
            onClick={onStartEditNote}
            className="mt-0.5 max-w-full truncate text-left text-[11px] italic text-amber-700 hover:text-amber-800"
            title="Edit note"
          >
            Note: {c.instructions}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStartEditNote}
            className="mt-0.5 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
          >
            + Note
          </button>
        )}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <span className="text-sm font-bold tabular-nums text-slate-900">{rupee((c.price + (c.modifierTotal || 0)) * c.quantity)}</span>
        <button
          type="button"
          onClick={onDec}
          aria-label={`Decrease ${c.name}`}
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors"
        >
          <MinusIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${c.name}`}
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-400 hover:bg-red-50 hover:text-red-500 transition-colors"
        >
          <XIcon className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

// `onHold` and `fastKeys` are accepted but intentionally UNUSED for v1 — a
// controller ruling from Task 4's fix loop: do NOT wire Hold-to-park or
// keyboard shortcuts here, they're out of scope for v1 (see the spec's
// "Out of scope (v1)" section), not in the user's confirmed feature list.
// One asymmetry worth knowing: `initialCart` CAN still receive a cart parked
// from OrderScreen (ParkedTray's resume() is shared across SpotMapPage), even
// though Super Flash POS has no way to park a cart of its own — a cart can
// arrive here, never leave via Hold.
export default function SuperFlashScreen({
  restaurantId, target = {}, menu = [], categoryColors = {}, presetCharges = [],
  offers = [], restaurant, fastKeys = {}, initialCart = [], onPunched, onBack, onHold,
  fullscreen = false, user = null, onSettleOpenChange,
}) {
  const [cart, setCart] = useState(initialCart);
  const [charges, setCharges] = useState([]);
  const [showChargePanel, setShowChargePanel] = useState(false);
  const [adHocName, setAdHocName] = useState('');
  const [adHocAmount, setAdHocAmount] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [skipKot, setSkipKot] = useState(false);
  const [showSettle, setShowSettle] = useState(false);
  // SpotMapPage narrows /pos's floating tab-switcher visibility to real
  // checkout, not merely "this screen is mounted" — so it needs to know when
  // OUR settle sheet specifically opens, distinct from SuperFlashScreen being
  // the active view at all.
  useEffect(() => { onSettleOpenChange?.(showSettle); }, [showSettle, onSettleOpenChange]);
  // Mobile has no persistent cart list (only the summary bar) — tapping the
  // item-count/total in that bar reveals this small review panel so a wrong
  // pick can be corrected there too, mirroring the desktop sidebar's list.
  const [showMobileCart, setShowMobileCart] = useState(false);
  /** Armed fast-pay method (flags.fastPayChips). null = Pay opens SettleSheet,
   *  which is what every store without the flag always does. */
  const [armedMethod, setArmedMethod] = useState(null);
  // Cart lineKey whose note input is open — mirrors OrderScreen.jsx's own
  // editingNoteLine (a single global id works fine since only one line's
  // note can be open at once, desktop sidebar and mobile sheet included).
  const [editingNoteLine, setEditingNoteLine] = useState(null);
  const [placing, setPlacing] = useState(false);
  // Mirrors OrderScreen.jsx's placingRef (:924,941,1076): a ref, not just the
  // `placing` state, because SettleSheet's own handleSettle does NOT await
  // onConfirm — its `settling` flag flips back to false in the same tick,
  // re-enabling "Pay & punch" while our POST is still in flight. Only a
  // synchronously-checked ref closes that window; state alone re-renders too
  // late to block the second tap.
  const placingRef = useRef(false);

  // Cart + charges + customer row ride along on a switch to the offline hub, same
  // as OrderScreen (OrderScreen.jsx:216-226) — a charge or a name typed here and
  // not yet punched must not vanish just because the connection dropped. Its own
  // surface (CART_SURFACES.superFlashOrder), not spotMapOrder: this screen has no
  // isTakeaway toggle (always counter/takeaway) and a different cart-line shape,
  // so a cart handed from OrderScreen must not be poured in here.
  useCartHandoff(
    CART_SURFACES.superFlashOrder,
    { items: cart, charges, customerName, customerPhone, skipKot },
    useCallback((handed) => {
      setCart(Array.isArray(handed.items) ? handed.items : []);
      setCharges(Array.isArray(handed.charges) ? handed.charges : []);
      setCustomerName(handed.customerName || '');
      setCustomerPhone(handed.customerPhone || '');
      setSkipKot(!!handed.skipKot);
    }, []),
  );

  const captureCustomer = restaurant?.settings?.fastPos?.captureCustomer ?? true;
  const itemsTotal = cart.reduce((s, c) => s + (c.price + (c.modifierTotal || 0)) * c.quantity, 0);
  // Exemption is a property of the menu item (MenuItem.taxExempt), not the screen —
  // SuperFlashHome.addDirect stamps it the same way OrderScreen's add() does
  // (OrderScreen.jsx:692). isOpenItem lines are exempt outright too, same as the
  // server (buildOrderItems) — mirrors OrderScreen.jsx:820-822 exactly. A resumed
  // cart is the only way an open item reaches this screen (Super Flash POS has no
  // open-item UI of its own), but it must still be priced correctly if one does.
  const exemptItemsTotal = cart.reduce(
    (s, c) => ((c.taxExempt || c.isOpenItem) ? s + (c.price + (c.modifierTotal || 0)) * c.quantity : s), 0);
  // Charges (packaging, service, etc.) — added at order time via the panel below.
  // SettleSheet's own `charges` prop only renders in mode="session" (it reads from
  // the session bill breakdown); mode="cart" has no server-side charge, so these
  // have to be folded into the total client-side and forwarded on punch.
  const chargesTotal = charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);

  // Evaluated offers for the current cart (pure, no side effects) — same call shape
  // OrderScreen.jsx:827-840 uses. price_override offers are already baked into each
  // item's price by SuperFlashHome (item.offerPrice), so this is only needed to find
  // the live `combo` offers below; Super Flash POS has no manual offer-selection UI
  // (no deal cards, no offerId), so evaluatedOffers' non-combo rows go unused here.
  const evaluatedOffers = useMemo(
    () =>
      (offers?.length
        ? evaluateOffers(
            offers,
            cart.map((c) => ({ menuItemId: c.menuItemId, price: c.price + (c.modifierTotal || 0), quantity: c.quantity })),
            itemsTotal
          )
        : []),
    [offers, cart, itemsTotal]
  );

  // Auto-combos: every live combo whose items are in the cart applies automatically
  // and stacks — mirrors OrderScreen.jsx:869-880 exactly (minus the excludeOfferId
  // term, since there is no selectable offer slot in Super Flash POS to exclude).
  const autoCombo = useMemo(() => {
    const activeComboIds = new Set(
      evaluatedOffers.filter((r) => r.type === 'combo' && r.active).map((r) => String(r.offerId)));
    const comboOffers = (offers || []).filter(
      (o) => o.type === 'combo' && activeComboIds.has(String(o._id)));
    return resolveAutoCombos(
      comboOffers,
      cart.map((c) => ({ menuItemId: c.menuItemId, price: c.price, quantity: c.quantity })));
  }, [offers, evaluatedOffers, cart]);
  const comboDiscount = autoCombo.totalDiscount || 0;

  // netTotal = itemsTotal - comboDiscount, then charges layer on top — same order of
  // operations as OrderScreen.jsx:882 (netTotal = itemsTotal - offerDiscount - comboDiscount,
  // charges/GST after). No offerDiscount term here: Super Flash POS never has a manually
  // selected offer to subtract, only auto-stacked combos.
  const netTotal = Math.max(0, itemsTotal - comboDiscount) + chargesTotal;
  // The punch stores a GST-inclusive total (server-side, same as OrderScreen's punch), so
  // the cart has to quote one too — mirrors OrderScreen.jsx:885-893 exactly, minus the
  // delivery-fee term (Super Flash POS is always counter/takeaway — no delivery leg).
  // gstOnBase returns null when the restaurant isn't GST-registered, so the ternary
  // below falls back to the plain netTotal for that store.
  const cartGst = gstOnBase({
    subtotal: itemsTotal,
    exemptSubtotal: exemptItemsTotal,
    discount: comboDiscount,
    chargesTotal,
    gstRatePercent: restaurant?.settings?.gstRatePercent,
  });
  const payableTotal = cartGst ? cartGst.grandTotal : netTotal;

  function addPresetCharge(p) {
    const amount = p.type === 'percent' ? Math.round(itemsTotal * p.value) / 100 : p.value;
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

  // Important #3: correct a wrong pick in place instead of abandoning the
  // whole cart via Back. Keyed by lineId ?? menuItemId — picker lines carry a
  // unique lineId (mirrors OrderScreen's decByLineId, OrderScreen.jsx:712-719);
  // direct-add lines merge onto menuItemId so that key alone is already unique.
  const lineKeyOf = (c) => c.lineId ?? c.menuItemId;

  const decCartLine = useCallback((line) => {
    const key = lineKeyOf(line);
    setCart((prev) => prev.flatMap((x) =>
      lineKeyOf(x) !== key ? [x] : x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : []));
  }, []);

  const removeCartLine = useCallback((line) => {
    const key = lineKeyOf(line);
    setCart((prev) => prev.filter((x) => lineKeyOf(x) !== key));
  }, []);

  // Mirrors OrderScreen.jsx's setLineNote (:749-750) exactly — same field,
  // same forwarding on punch (below), so a note set here survives identically.
  const setLineNote = useCallback((line, text) => {
    const key = lineKeyOf(line);
    setCart((prev) => prev.map((x) => (lineKeyOf(x) === key ? { ...x, instructions: text } : x)));
  }, []);

  // SettleSheet's onConfirm contract (SettleSheet.jsx:35, called :744):
  //   onConfirm(body, manualDiscount, offerPayload)
  // Mirrors OrderScreen.jsx's payAndPunch (:1089-1095) exactly — forwards all
  // three args into the payload instead of silently dropping the discount/offer
  // a cashier picked inside the sheet (Critical #1: the sheet showed a lower
  // figure, the customer paid that, and the punched order recorded full price).
  const punch = async (paymentBody, manualDiscount = null, offerPayload = null) => {
    // Re-entry guard (Critical #2), mirrors OrderScreen.jsx:924 exactly. The ref
    // check is what actually stops a double-tap; `placing` state is also checked
    // for parity with OrderScreen but the ref is load-bearing (see the note above
    // placingRef's declaration).
    if (placingRef.current || placing || cart.length === 0) return;
    placingRef.current = true;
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
        // Super Flash POS has no UI of its own to create an open item, set a
        // per-item note, or tag a line's upsell source — but `initialCart` can
        // still arrive from a resumed parked cart or a hub-switch cart handoff
        // built on OrderScreen, which does have all three. Silently dropping
        // `source` loses upsell attribution; mishandling an open line (sending
        // `menuItemId: undefined`) would 400 on the server (Important #8).
        items: cart.map((c) => ({
          ...(c.isOpenItem ? { isOpenItem: true, name: c.name } : { menuItemId: c.menuItemId }),
          quantity: c.quantity,
          price: c.price,
          ...(c.source ? { source: c.source } : {}),
          ...(c.instructions?.trim() ? { instructions: c.instructions.trim().slice(0, 140) } : {}),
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
      if (manualDiscount) payload.manualDiscount = manualDiscount;
      if (offerPayload?.offerId) payload.offerId = offerPayload.offerId;
      // SettleSheet's onConfirm body carries `print: false` for its plain "Settle"
      // button and `sendEbill: true` for "Settle & e-bill" (SettleSheet.jsx:620-752)
      // — both were silently dropped here, so "Settle" (no print) always printed
      // anyway and the e-bill never sent.
      if (paymentBody?.print === false) payload.print = false;
      if (paymentBody?.sendEbill) payload.sendEbill = true;
      // SettleSheet's own body can carry a customerName/Phone it captured/validated
      // itself (required for "Settle & e-bill") — prefer that over this screen's own
      // name/phone fields when the sheet sent one. Screen-state fallback stays
      // captureCustomer-gated, same as OrderScreen.jsx (Important #13) — only
      // reachable via a restored cart handoff, since Super Flash's own UI already
      // hides the name/phone fields when the setting is off.
      // Only trusted when the setting is on or the cashier asked for an e-bill — the
      // sheet echoes this screen's own (possibly hidden) name/phone back otherwise.
      const useSheetCustomer = captureCustomer || Boolean(paymentBody?.sendEbill);
      const settleCustomerName = useSheetCustomer ? paymentBody?.customerName?.trim() : undefined;
      const settleCustomerPhone = useSheetCustomer ? paymentBody?.customerPhone?.trim() : undefined;
      if (settleCustomerName) payload.customerName = settleCustomerName;
      else if (captureCustomer && customerName.trim()) payload.customerName = customerName.trim();
      if (settleCustomerPhone) payload.customerPhone = settleCustomerPhone;
      else if (captureCustomer && customerPhone.trim()) payload.customerPhone = customerPhone.trim();
      if (charges.length) payload.charges = charges.map((c) => ({ name: c.name, amount: c.amount }));
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/manual`, payload);
      setCart([]);
      setCharges([]);
      setCustomerName('');
      setCustomerPhone('');
      setSkipKot(false);
      setShowSettle(false);
      // Disarm on success only. A failed punch keeps the chip lit so the
      // cashier retries the same method rather than re-picking it, and a
      // half-finished sale never silently becomes an unpaid one.
      setArmedMethod(null);
      onPunched?.(data);
    } catch (e) {
      alert(e?.response?.data?.error || 'Failed to punch order');
    } finally {
      placingRef.current = false;
      setPlacing(false);
    }
  };

  /** Chips this store shows — empty unless flags.fastPayChips is on. */
  const payMethods = fastPayMethods(restaurant);

  /**
   * The Pay button. With a chip armed it punches straight through with that
   * method, calling the SAME `punch` SettleSheet's onConfirm calls, so pricing,
   * offers, auto-combos, GST and the e-bill path are byte-identical either way.
   * With nothing armed — and at every store without the flag — it opens the
   * sheet exactly as before.
   */
  const handlePay = () => {
    const action = resolvePayAction({ restaurant, armed: armedMethod, isEmpty: cart.length === 0 });
    if (action.kind === 'punch') return punch({ paymentMethod: action.paymentMethod });
    if (action.kind === 'sheet') setShowSettle(true);
    return undefined;
  };

  return (
    <div className="flex h-full flex-col">
      {/* One compact toolbar row instead of three stacked ones (spot label, customer
          info, add-charge each used to be their own full-width row — a lot of
          vertical space spent before a single menu item was on screen). A back
          button only when there's somewhere to go back TO: SpotMapPage mounts this
          screen two ways — as a step reached from FlashHome's "New order" (onBack
          provided), or, when punchScreen is 'super', as the takeaway landing screen
          itself (nothing to go "back" to, onBack omitted, button doesn't render). */}
      {/* Two predictable rows, not one row of flex-wrap chaos — cramming the
          label, both customer fields, Skip KOT, the charge button/chips, and
          Full screen into a single wrapping row read fine at desktop width
          but broke on a phone: elements wrapped mid-group with no visual
          grouping, and text overlapped (visible in a real device screenshot).
          Row 1 is short and never wraps badly even on a narrow phone; Row 2
          (customer info, the widest content) gets its own full-width line
          only when it's actually needed (captureCustomer on). */}
      <div className="shrink-0 flex items-center gap-1.5 border-b border-slate-100 bg-white px-3 py-1.5">
        {/* In fullscreen, this replaces FullScreenPos's floating top-left
            "Signed in as" badge — shown inline, beside the spot label,
            instead of an absolute overlay with no reserved space. */}
        {fullscreen && <SignedInAvatar user={user} />}
        {onBack && (
          <button
            onClick={onBack}
            aria-label="Back"
            className="p-1.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 transition-colors shrink-0"
          >
            <BackIcon className="w-4 h-4" />
          </button>
        )}
        <span className="text-sm font-black text-slate-900 shrink-0 truncate">{target.label || 'Counter'}</span>
        <button
          onClick={() => setShowChargePanel((v) => !v)}
          aria-label="Add charge"
          aria-expanded={showChargePanel}
          className="flex items-center gap-1 text-xs font-bold text-blue-600 border border-blue-200 bg-blue-50 rounded-lg px-2 py-1.5 hover:bg-blue-100 transition-colors shrink-0"
        >
          <PlusIcon className="w-3 h-3" />
          <span className="hidden sm:inline">Charge</span>
        </button>
        {charges.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto min-w-0">
            {charges.map((c, i) => (
              <span key={i} className="flex items-center gap-1 text-xs bg-slate-100 rounded-full pl-2 pr-1 py-1 text-slate-700 shrink-0 whitespace-nowrap">
                {c.name} · {rupee(c.amount)}
                <button onClick={() => removeCharge(i)} aria-label={`Remove charge ${c.name}`} className="text-slate-400 hover:text-red-500">
                  <XIcon className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        {/* Full screen — same "/pos" chrome-free route the spot-grid home already
            offers (SpotMapPage.jsx's own Full-screen button, also desktop-only —
            `hidden md:flex` there too); Super Flash POS is a counter kiosk screen,
            so it earns the same escape hatch, but only on a screen actually big
            enough to be a counter kiosk. Hidden when we're already there (mounted
            via FullScreenPos with fullscreen=true — that route has its own corner
            fullscreen toggle already). */}
        {!fullscreen && (
          <button
            onClick={() => { window.location.href = '/pos'; }}
            aria-label="Full screen"
            className="ml-auto hidden md:flex items-center gap-1.5 min-h-[32px] rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition-colors shrink-0"
          >
            <FullScreenIcon className="w-3.5 h-3.5" />
            <span>Full screen</span>
          </button>
        )}
      </div>

      {captureCustomer && (
        <div className="shrink-0 flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-white px-3 py-1.5">
          <input
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="Customer name (optional)"
            className="min-w-[120px] flex-1 rounded-lg border border-slate-200 bg-[#f6f6f4] px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-colors"
          />
          <input
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="Phone (optional)"
            className="w-32 shrink-0 rounded-lg border border-slate-200 bg-[#f6f6f4] px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-colors"
          />
          <label className="flex items-center gap-1 text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
            <input type="checkbox" checked={skipKot} onChange={(e) => setSkipKot(e.target.checked)} className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
            Skip KOT
          </label>
        </div>
      )}

      {/* Add-charge panel — a dropdown-style popover, not a permanent row, so it
          costs zero vertical space when closed (the common case). */}
      {showChargePanel && (
        <div className="shrink-0 relative z-30 border-b border-slate-100 bg-white px-3 py-2">
          <div className="max-w-sm border border-slate-200 rounded-lg p-2 bg-slate-50 shadow-lg">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Add charge</span>
              <button onClick={() => setShowChargePanel(false)} aria-label="Close charge panel" className="p-1 text-slate-400 hover:text-slate-600">
                <XIcon className="w-3.5 h-3.5" />
              </button>
            </div>
            {/* Presets with autoApplyTo === 'takeaway' | 'all' are already added by the
                server on every punch (SuperFlashScreen always sends isTakeaway: true) —
                offering them here too would let a cashier double-bill the customer by
                tapping what looks like a manual charge. Matches OrderScreen.jsx:2169. */}
            {presetCharges.filter((p) => p.enabled !== false && (p.autoApplyTo || 'none') === 'none').map((p, i) => (
              <button
                key={i}
                onClick={() => addPresetCharge(p)}
                className="w-full text-left text-sm px-2 py-1.5 rounded-lg hover:bg-blue-50 flex justify-between items-center mb-1 text-slate-700"
              >
                <span className="font-medium">{p.name}</span>
                <span className="text-slate-400 text-xs">{p.type === 'percent' ? `${p.value}%` : rupee(p.value)}</span>
              </button>
            ))}
            <div className="flex gap-1.5 mt-1">
              <input
                className="flex-1 min-w-0 border border-slate-200 rounded-lg px-2 py-1 text-sm text-slate-800 outline-none"
                placeholder="Name"
                aria-label="Charge name"
                value={adHocName}
                onChange={(e) => setAdHocName(e.target.value)}
              />
              <input
                className="w-20 min-w-0 shrink-0 border border-slate-200 rounded-lg px-2 py-1 text-sm text-slate-800 outline-none"
                placeholder="Amt"
                aria-label="Charge amount"
                type="number"
                value={adHocAmount}
                onChange={(e) => setAdHocAmount(e.target.value)}
              />
              <button
                onClick={addAdHocCharge}
                aria-label="Add ad-hoc charge"
                className="bg-blue-600 text-white rounded-lg px-2 py-1.5 hover:bg-blue-700 transition-colors"
              >
                <PlusIcon className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        <div className="flex-1 min-w-0 flex flex-col">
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
        <div className="hidden md:flex w-80 shrink-0 flex-col border-l border-slate-100 bg-white">
          <div className="flex-1 overflow-y-auto p-4">
            <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-500">Cart · {cart.length} items</h3>
            {cart.length === 0 ? (
              <p className="text-sm text-slate-400">Cart empty — tap items to add</p>
            ) : cart.map((c) => (
              <CartLineRow
                key={c.lineId ?? c.menuItemId}
                c={c}
                onDec={() => decCartLine(c)}
                onRemove={() => removeCartLine(c)}
                isEditingNote={editingNoteLine === lineKeyOf(c)}
                onStartEditNote={() => setEditingNoteLine(lineKeyOf(c))}
                onChangeNote={(text) => setLineNote(c, text)}
                onStopEditNote={() => setEditingNoteLine(null)}
              />
            ))}
          </div>
          {cart.length > 0 && (
            <div className="shrink-0 border-t border-slate-100 p-4 space-y-3">
              {/* Tax breakdown — same fields gstOnBase returns for OrderScreen's own
                  cart footer; cartGst is null for a non-GST-registered store, so
                  this block (and the "CGST 0.0%" line it would otherwise print)
                  simply doesn't render there. */}
              {cartGst && (
                <div className="space-y-1 text-sm">
                  <div className="flex justify-between text-slate-500">
                    <span>Subtotal</span>
                    <span className="tabular-nums">{rupee(itemsTotal - comboDiscount)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>CGST @ {cartGst.cgstPercent}%</span>
                    <span className="tabular-nums">{rupee(cartGst.cgstAmount)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>SGST @ {cartGst.sgstPercent}%</span>
                    <span className="tabular-nums">{rupee(cartGst.sgstAmount)}</span>
                  </div>
                </div>
              )}
              <div className="flex justify-between items-baseline border-t border-slate-100 pt-3">
                <span className="text-sm font-bold uppercase tracking-wide text-slate-500">Total</span>
                <span className="text-2xl font-black tabular-nums tracking-tight text-slate-900">{rupee(payableTotal)}</span>
              </div>
              <FastPayChips
                methods={payMethods}
                armed={armedMethod}
                onArm={setArmedMethod}
                disabled={placing}
              />
              <button
                onClick={handlePay}
                disabled={placing}
                className="w-full rounded-2xl bg-gradient-to-b from-blue-600 to-blue-700 py-4 text-lg font-extrabold text-white shadow-md transition hover:from-blue-700 hover:to-blue-800 active:scale-[0.99] motion-reduce:transition-none disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {placing ? 'Punching…' : armedMethod ? `Pay · ${METHOD_LABEL[armedMethod]}` : 'Pay'}
              </button>
            </div>
          )}
        </div>

        {/* Mobile persistent bottom bar. z-40 + an opaque background + its own
            shadow: without an explicit z-index this sat BELOW the grid's sticky
            category header (z-20) in the browser's stacking order, so the header
            of whatever category happened to be docked at that scroll position
            rendered visually on top of/through the bar — looked exactly like the
            two clashing on a real device (a live screenshot caught it). */}
        {cart.length === 0 ? (
          <div
            className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white px-4 py-3 text-center text-sm text-slate-500 shadow-[0_-4px_16px_rgba(12,10,9,0.08)]"
            style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
          >
            Cart empty — tap items to add
          </div>
        ) : (
          <>
            {/* Cart-review panel — no persistent cart list otherwise exists on
                mobile, so a wrong pick had no way to be corrected short of
                Back. Toggled by tapping the summary itself (below). */}
            {showMobileCart && (
              <div className="md:hidden fixed inset-x-0 bottom-[52px] z-40 max-h-64 overflow-y-auto rounded-t-2xl border border-b-0 border-slate-100 bg-white px-4 py-3 shadow-[0_-4px_16px_rgba(12,10,9,0.08)]">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Cart · {cart.length} items</span>
                  <button
                    type="button"
                    onClick={() => setShowMobileCart(false)}
                    aria-label="Close cart"
                    className="p-1 text-slate-400 hover:text-slate-600"
                  >
                    <XIcon className="w-4 h-4" />
                  </button>
                </div>
                {cart.map((c) => (
                  <CartLineRow
                    key={c.lineId ?? c.menuItemId}
                    c={c}
                    onDec={() => decCartLine(c)}
                    onRemove={() => removeCartLine(c)}
                    isEditingNote={editingNoteLine === lineKeyOf(c)}
                    onStartEditNote={() => setEditingNoteLine(lineKeyOf(c))}
                    onChangeNote={(text) => setLineNote(c, text)}
                    onStopEditNote={() => setEditingNoteLine(null)}
                  />
                ))}
              </div>
            )}
            <div
              className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white px-4 py-2.5 flex flex-col gap-2 shadow-[0_-4px_16px_rgba(12,10,9,0.08)]"
              style={{ paddingBottom: 'calc(0.625rem + env(safe-area-inset-bottom))' }}
            >
              {/* Chips get their own row above the total/Pay line. Squeezed in
                  beside them they would each be well under the 44px minimum
                  touch target at 390px, on the one control where a mis-tap
                  settles by the wrong method. */}
              <FastPayChips
                methods={payMethods}
                armed={armedMethod}
                onArm={setArmedMethod}
                disabled={placing}
                size="sm"
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowMobileCart((v) => !v)}
                  aria-label="View cart"
                  aria-expanded={showMobileCart}
                  className="flex-1 text-left"
                >
                  <div className="text-[10px] text-slate-400">{cart.length} items</div>
                  <div className="text-base font-black tabular-nums tracking-tight text-slate-900">{rupee(payableTotal)}</div>
                </button>
                <button
                  onClick={handlePay}
                  disabled={placing}
                  className="rounded-xl bg-gradient-to-b from-blue-600 to-blue-700 px-6 py-2.5 text-sm font-extrabold text-white shadow-md transition hover:from-blue-700 hover:to-blue-800 active:scale-[0.99] motion-reduce:transition-none disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {placing ? 'Punching…' : armedMethod ? `Pay · ${METHOD_LABEL[armedMethod]}` : 'Pay'}
                </button>
              </div>
            </div>
          </>
        )}

        {showSettle && (
          <SettleSheet
            mode="cart"
            restaurantId={restaurantId}
            table={{ tableId: null, tableNumber: target.label || 'Counter' }}
            lineItems={cart.map((c) => ({ name: c.name, quantity: c.quantity, price: c.price + (c.modifierTotal || 0), taxExempt: c.taxExempt || c.isOpenItem || undefined }))}
            total={payableTotal}
            appliedCombos={autoCombo.appliedCombos}
            discounts={[]}
            offers={offers}
            customerName={customerName || undefined}
            customerPhone={customerPhone || undefined}
            ebillEnabled={restaurant?.settings?.whatsapp?.ebillEnabled ?? false}
            primaryLabel="Pay & punch"
            onConfirm={punch}
            onClose={() => setShowSettle(false)}
          />
        )}
      </div>
    </div>
  );
}
