// client/src/pages/owner/spotmap/SettleSheet.jsx
//
// UI/UX rules applied (ui-ux-pro-max):
//   - Flat design, dark-on-light (#0f172a on white). No emoji — inline SVG only.
//   - Touch targets ≥ 44px height. Explicit text colours everywhere.
//   - Single primary CTA (green Settle & print bill) at the bottom.
//   - Payment chips compact 4-up row; split allocation rows with live balance indicator.
//   - UPI QR rendered via qrcode.react QRCodeSVG when UPI/Split-with-UPI chosen + upiId present.
//   - Misc charge picker: note — there is NO session-level misc-charge endpoint yet;
//     the UI renders the picker but charges are applied at order-punch time via ItemGridCart.
//     See report: fp-task-E6-report.md § "Misc charge apply decision".
//   - OFFERS block (ui-ux-pro-max §8 Forms & Feedback + §4 Style):
//     amber palette, 44px chip touch targets, promo code input with Apply, mutually exclusive
//     with manualDiscount + redeemPoints (mirrors existing "discount clears redeem" pattern).
//
// Props (shared):
//   restaurantId  string
//   table         { tableId, tableNumber }
//   discounts     [{ name, type, value, maxAmount? }]  — presets
//   charges       [{ name, type, value, enabled? }]    — misc charge presets (display-only)
//   upiId         string | null
//   onClose       () => void
//   mode          'session' | 'cart' | 'order'  (default: 'session')
//   offers        [Offer]  — evaluated client-side via evaluateOffers; optional
//   offerId       string | null  — pre-selected offer id from OrderScreen
//
// mode === 'session' (default):
//   bill          billPayload from GET /restaurants/:rid/tables/:tableId/bill  (may be null → self-fetch)
//   onSettled     () => void
//
// mode === 'cart' | 'order':
//   lineItems     [{ name, quantity, price }]
//   total         number
//   primaryLabel  string  (default: "Settle & print bill")
//   onConfirm     ({ paymentMethod } | { paymentSplits }, manualDiscount, { offerId, offerCode? }) => void

import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import axios from '../../../api/axiosInstance.js';
import { evaluateOffers } from './offerEligibility.js';
import { rupees2 } from '../../../utils/money.js';
import { isValidPhone } from '../../../utils/phone.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { dispatchPrint, printThroughHubOnly } from '../../../services/printDispatcher.js';
import { isHubOrigin } from '../../../services/hubOrigin.js';
// The cloud's own billing maths, imported rather than mirrored — see
// print-agent-desktop/src/hub/sessionBillView.js for why this is the one rule that
// must never have two implementations.
import { computeSessionBill } from '../../../../../server/src/services/sessionBill.service.js';
import { printOrderReceiptViaBrowser } from '../../../services/browserPrinter.js';
import { withLogoPrint } from '../../../services/logoPrint.js';
import { mergeBillLines } from '../../../services/billLines.js';
import { computeChange, tenderSuggestions } from '../../../utils/cashChange.js';

// ─── Inline SVG Icons (no emoji) ─────────────────────────────────────────────

function SvgWrap({ className = 'w-4 h-4', children }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function PlusIcon(p) {
  return <SvgWrap {...p}><path d="M12 5v14M5 12h14" /></SvgWrap>;
}
function XIcon(p) {
  return <SvgWrap {...p}><path d="M18 6 6 18M6 6l12 12" /></SvgWrap>;
}
function PrintIcon(p) {
  return (
    <SvgWrap {...p}>
      <path d="M6 9V2h12v7" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <path d="M6 14h12v8H6z" />
    </SvgWrap>
  );
}
function CheckCircleIcon(p) {
  return (
    <SvgWrap {...p}>
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </SvgWrap>
  );
}
function TagIcon(p) {
  return (
    <SvgWrap {...p}>
      <path d="M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
      <circle cx="7" cy="7" r="1.5" />
    </SvgWrap>
  );
}
function CheckSmallIcon(p) {
  return (
    <SvgWrap {...p}>
      <polyline points="20 6 9 17 4 12" />
    </SvgWrap>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;
const TOL = 0.02;

const METHODS = ['cash', 'upi', 'card'];
const METHOD_LABELS = { cash: 'Cash', upi: 'UPI', card: 'Card', split: 'Split' };

function buildUpiUri(upiId, amount) {
  return `upi://pay?pa=${encodeURIComponent(upiId)}&am=${Math.round(amount)}&cu=INR`;
}

// ─── Sub-components ──────────────────────────────────────────────────────────

/** Compact pill used inside the discount/charge pickers. */
function PresetRow({ label, meta, onClick }) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center justify-between px-3 py-2.5 text-sm text-gray-900 hover:bg-gray-50 rounded-lg transition-colors"
      style={{ minHeight: 44 }}
    >
      <span className="font-semibold">{label}</span>
      <span className="text-gray-500 text-xs">{meta}</span>
    </button>
  );
}

/** Floating picker panel. */
function PickerPanel({ title, children, onClose }) {
  return (
    <div className="absolute left-0 right-0 z-10 bg-white border border-gray-200 rounded-xl shadow-lg mx-4 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-gray-100">
        <span className="text-xs font-black text-gray-700 uppercase tracking-wide">{title}</span>
        <button
          onClick={onClose}
          aria-label="Close picker"
          className="p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
          style={{ minWidth: 32, minHeight: 32 }}
        >
          <XIcon className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="p-2">{children}</div>
    </div>
  );
}

/** Single split allocation row: method selector + amount input. */
function SplitRow({ row, idx, grandTotal, onChange, onRemove, canRemove }) {
  return (
    <div className="flex items-center gap-2 py-1.5">
      <select
        value={row.method}
        onChange={(e) => onChange(idx, 'method', e.target.value)}
        className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-400"
        style={{ minHeight: 38 }}
        aria-label={`Payment method for row ${idx + 1}`}
      >
        {METHODS.map((m) => (
          <option key={m} value={m}>{METHOD_LABELS[m]}</option>
        ))}
      </select>
      <input
        type="number"
        min="0"
        max={grandTotal}
        value={row.amount}
        onChange={(e) => onChange(idx, 'amount', e.target.value)}
        className="flex-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-400 tabular-nums"
        style={{ minHeight: 38 }}
        aria-label={`Amount for row ${idx + 1}`}
      />
      {canRemove && (
        <button
          onClick={() => onRemove(idx)}
          aria-label="Remove split row"
          className="p-1.5 rounded-lg text-gray-400 hover:text-red-500 transition-colors"
          style={{ minWidth: 32, minHeight: 32 }}
        >
          <XIcon className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

// Flat amount for a cart/order manual discount ({ name, type|discountType, value, maxAmount? })
// against a gross base. Mirrors the server's percentage/fixed + cap math for a live preview.
function manualDiscountAmountFor(md, base) {
  if (!md) return 0;
  const value = Number(md.value) || 0;
  const type = md.type || md.discountType;
  let amt =
    type === 'percentage'
      ? Math.round((base * Math.min(100, Math.max(0, value))) / 100)
      : Math.max(0, value); // fixed
  if (md.maxAmount != null && Number.isFinite(Number(md.maxAmount))) amt = Math.min(amt, Number(md.maxAmount));
  return Math.max(0, Math.min(amt, base));
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function SettleSheet({
  // shared
  restaurantId,
  table,
  discounts = [],
  charges = [],
  upiId,
  onClose,
  mode = 'session',
  // session-only
  bill: initialBill,
  onSettled,
  // cart/order-only
  lineItems,
  total: propTotal,
  // Auto-applied combos (cart/order mode) — already subtracted from `total` by the
  // caller; passed here only to render one transparency line per combo.
  appliedCombos: appliedCombosProp = [],
  // order-mode only: discount already baked into `total` from when the order was punched
  // (order.discountAmount). The server REPLACES it if a new offer/discount is chosen at
  // settle, so we add it back before subtracting the new one (mirrors session replace-logic).
  orderDiscountApplied = 0,
  primaryLabel = 'Settle & print bill',
  ebillEnabled = false,
  onConfirm,
  // loyalty
  // { enabled, balance, redeemValuePerPoint, minRedeemPoints }
  loyalty,
  // explicit customer for cart/order mode (session mode reads from bill).
  // The order/cart punch saves the customer onto the ORDER; the settle sheet must
  // surface it so the cashier sees who the bill is for. Without customerName here,
  // a name captured at punch (Fast POS) never appears on the settle sheet.
  customerName: customerNameProp = '',
  customerPhone: customerPhoneProp,
  // offers
  offers = [],
  // pre-selected offer id (from OrderScreen when user picked an offer before opening SettleSheet)
  offerId: initialOfferId = null,
}) {
  const isSession = mode === 'session';
  const restaurant = useRestaurant();
  // Per-store setting: some counters don't want the offers/promo block at settle.
  // A pre-selected offer (picked on the order screen) still applies — only the
  // in-sheet picker is hidden.
  const showOffersBlock = restaurant?.settings?.fastPos?.showOffersOnSettle ?? true;
  /**
   * flags.cashTendered — "Cash received" / "Return" under the payment chips.
   * La Tinns, 2026-11-16: the counter was working out ₹500 against a ₹493 bill
   * in their heads. Display only; nothing is sent to the server, because
   * tendered minus change IS the bill amount and the drawer already knows it.
   */
  const cashTenderedOn = restaurant?.flags?.cashTendered === true;
  const [cashTendered, setCashTendered] = useState('');

  // Live bill — refreshed after discount/charge apply (session only)
  const [bill, setBill] = useState(isSession ? initialBill : null);
  const [printing, setPrinting] = useState(false);
  const [picker, setPicker] = useState(null); // 'discount' | 'charge' | null
  const [payMode, setPayMode] = useState('cash'); // 'cash' | 'upi' | 'card' | 'split'
  const [splitRows, setSplitRows] = useState([
    { method: 'cash', amount: '' },
    { method: 'upi', amount: '' },
  ]);
  const [settling, setSettling] = useState(false);
  const [error, setError] = useState('');
  const [applyingDiscount, setApplyingDiscount] = useState(false);
  // cart/order mode: track manual discount selection for onConfirm
  const [manualDiscount, setManualDiscount] = useState(null);
  // free-form "custom discount" entry inside the discount picker
  const [customDiscType, setCustomDiscType] = useState('fixed'); // 'fixed' | 'percentage'
  const [customDiscValue, setCustomDiscValue] = useState('');
  // Customer-detail capture at settle time (when none was taken at order time)
  const [showCustForm, setShowCustForm] = useState(false);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [savingCust, setSavingCust] = useState(false);
  const [recognizedCust, setRecognizedCust] = useState(null); // { name, loyaltyPoints, totalOrders }
  const [orderCust, setOrderCust] = useState(null); // order-mode captured customer { name, phone }
  // Type-ahead: matches for the customer name/phone inputs
  const [custMatches, setCustMatches] = useState([]);
  const [custQuery, setCustQuery] = useState(''); // text driving the search (name or phone field)
  const [showCustDropdown, setShowCustDropdown] = useState(false);
  // Loyalty redeem
  const [redeemPoints, setRedeemPoints] = useState('');
  // Offers
  const [selectedOfferId, setSelectedOfferId] = useState(initialOfferId ?? null);
  const [promoCode, setPromoCode] = useState('');
  const [promoError, setPromoError] = useState('');

  /**
   * Offline, a session discount cannot be written to the session when it is applied
   * (see applyDiscount), so the bill the hub just served does not know about it yet.
   * Recompute here with the CLOUD'S OWN `computeSessionBill` — the same function the
   * hub and the server call — so the figure on screen is the figure the customer will
   * be charged when this replays. Without it a captain applies a discount, watches the
   * total not move, and collects the wrong amount.
   *
   * Online this never runs: the discount is already on the session and `bill` carries it.
   */
  const offlineDiscountedBill = useMemo(() => {
    if (!isSession || !manualDiscount || !isHubOrigin() || !bill?.orders) return null;
    try {
      return computeSessionBill(
        { manualDiscount: {
          type: manualDiscount.type,
          discountType: manualDiscount.type,
          value: manualDiscount.value,
          ...(manualDiscount.maxAmount != null ? { maxAmount: manualDiscount.maxAmount } : {}),
        } },
        bill.orders,
        Number(restaurant?.settings?.gstRatePercent) || 0,
      );
    } catch {
      return null; // never let a preview break the ability to settle
    }
  }, [isSession, manualDiscount, bill, restaurant]);

  // Derived totals differ by mode
  const grandTotal = isSession
    ? (offlineDiscountedBill?.grandTotal ?? bill?.grandTotal ?? 0)
    : (propTotal ?? 0);
  const breakdown = isSession ? (offlineDiscountedBill ?? bill?.billBreakdown ?? {}) : {};

  // ── Evaluated offers (client-side preview) ──────────────────────────────────
  // cart/order: evaluate against lineItems; session: evaluate against bill items
  const evaluatedOffers = useMemo(() => {
    if (!offers || offers.length === 0) return [];
    const items = isSession
      ? (bill?.orders ?? []).flatMap((o) => o.items ?? []).map((it) => ({
          menuItemId: it.menuItemId || it._id || it.name,
          price: it.price,
          quantity: it.quantity,
        }))
      : (lineItems ?? []).map((it) => ({
          menuItemId: it.menuItemId || it.name,
          price: it.price,
          quantity: it.quantity,
        }));
    const subtotal = isSession
      ? (bill?.billBreakdown?.rawSubtotal ?? grandTotal)
      : (propTotal ?? 0);
    return evaluateOffers(offers, items, subtotal);
  }, [offers, isSession, bill, lineItems, propTotal, grandTotal]);

  // Selected offer row (for discount preview display)
  const selectedOfferRow = selectedOfferId
    ? evaluatedOffers.find((r) => r.offerId === selectedOfferId) || null
    : null;

  // Whether ANY offer is selected (used for mutual exclusivity with discount + loyalty)
  const offerSelected = !!selectedOfferId;

  // ── Live discount preview so the displayed Total — and the split / UPI / redeem targets —
  //    match what will actually be charged, in EVERY mode: dine-in (session) AND takeaway /
  //    delivery (cart/order). Previously only session mode previewed, so takeaway & delivery
  //    showed the original (pre-discount) price. ────────────────────────────────────────────
  //
  // Offer being applied now (any mode). Session sends offerId at bill-done; cart/order sends
  // it at pay/settle — either way the server discounts, so preview it here.
  const previewOfferDiscount =
    selectedOfferRow && selectedOfferRow.discountPreview > 0 ? selectedOfferRow.discountPreview : 0;
  // Manual discount: session already has it inside grandTotal (server breakdown); cart/order
  // holds it in local state against a GROSS propTotal, so compute + subtract it here.
  const manualDiscountPreview =
    !isSession && manualDiscount && !offerSelected ? manualDiscountAmountFor(manualDiscount, grandTotal) : 0;
  // When a NEW offer/discount is chosen at settle, the server REPLACES the one already baked
  // into grandTotal rather than stacking (session: manualDiscount.replacedOffer; order:
  // settle overwrites order.appliedOffer). So add the replaced amount back before subtracting
  // the new one, to avoid double-counting:
  //  - session: the punch-time offers (breakdown.offerDiscountTotal)
  //  - order:   the pay-later order's own discount (orderDiscountApplied)
  //  - cart:    fresh cart, nothing baked in → 0
  const applyingNewDiscount = previewOfferDiscount > 0 || manualDiscountPreview > 0;
  const replacedDiscount = isSession
    ? (Number(breakdown.offerDiscountTotal) || 0)
    : (Number(orderDiscountApplied) || 0);
  // Pre-discount base for the struck-through "before" price.
  const preOfferTotal = grandTotal + (applyingNewDiscount ? replacedDiscount : 0);
  const payableTotal = Math.max(0, preOfferTotal - previewOfferDiscount - manualDiscountPreview);
  // Cash-received maths. Kept out of the component (utils/cashChange.js) so the
  // ₹500-against-₹493 case is pinned by tests rather than by reading the JSX.
  const change = useMemo(() => computeChange(cashTendered, payableTotal), [cashTendered, payableTotal]);
  const tenderChips = useMemo(() => tenderSuggestions(payableTotal), [payableTotal]);
  useEffect(() => {
    if (payMode !== 'cash') setCashTendered('');
  }, [payMode]);

  // Cart/order mode has no server breakdown to read, and any discount applied here
  // moves the total — so back the tax out of the figure actually being charged.
  // Under exclusive pricing the total is base × (1 + rate/100), so this always
  // reconciles with the Total shown below, discount or not.
  //
  // A taxExempt line (mineral water, an open item) is never part of that base
  // and is never discounted (mirrors billingMath.js — a discount only ever
  // reduces the taxable slice). So its price comes straight off the line items
  // at face value; only what's LEFT of payableTotal after removing it gets
  // reverse-taxed. This is exact, not a proportional guess — the exempt price
  // does not move just because a settle-time discount changed the total.
  const settleGstRate = Number(restaurant?.settings?.gstRatePercent) || 0;
  const exemptFromLineItems = (lineItems ?? []).reduce(
    (s, li) => s + (li.taxExempt ? (Number(li.price) || 0) * (Number(li.quantity) || 0) : 0), 0);
  const payableGst = !isSession && settleGstRate > 0 && payableTotal > 0
    ? (() => {
        const exempt = Math.min(exemptFromLineItems, payableTotal);
        const taxablePortion = Math.max(0, payableTotal - exempt);
        const taxable = Math.round((taxablePortion / (1 + settleGstRate / 100)) * 100) / 100;
        return {
          taxable,
          exempt,
          totalTax: Math.round((taxablePortion - taxable) * 100) / 100,
          half: settleGstRate / 2,
        };
      })()
    : null;

  // Existing customer for this bill (session mode): the session fields first, else the customer
  // captured in Fast POS on the latest ORDER, which the dine-in punch stores on the order (not
  // the session) and the bill surfaces as `orderCustomerHint`. Without this fallback a customer
  // added at punch never appears on the settle sheet.
  const billCustName = isSession ? (bill?.customerName || bill?.orderCustomerHint?.customerName || '') : '';
  const billCustPhone = isSession ? (bill?.customerPhone || bill?.orderCustomerHint?.customerPhone || '') : '';

  // Seed the editable customer inputs once from the existing customer, so opening the form or
  // hitting "Save customer" starts pre-filled with what Fast POS captured (without clobbering
  // anything the cashier types).
  // Order mode (Flash / Super Flash / takeaway) seeds from the customer captured at
  // punch too — the e-bill box used to open empty even though the bill was going to
  // "blue shirt" (BUG-026 follow-up).
  const seedName = isSession ? billCustName : (orderCust?.name || customerNameProp || '');
  const seedPhone = isSession ? billCustPhone : (orderCust?.phone || customerPhoneProp || '');
  const seededCustRef = useRef(false);
  useEffect(() => {
    if (seededCustRef.current) return;
    if (seedName || seedPhone) {
      setCustName((p) => (p ? p : seedName));
      setCustPhone((p) => (p ? p : seedPhone));
      seededCustRef.current = true;
    }
  }, [seedName, seedPhone]);

  // Loyalty redeem: session mode falls back to bill?.loyalty when no loyalty prop passed
  const effectiveLoyalty = loyalty || (isSession ? bill?.loyalty : null);
  const effectivePhone = isSession ? billCustPhone : (orderCust?.phone || customerPhoneProp || '');
  const effectiveName = isSession ? billCustName : (orderCust?.name || customerNameProp || '');
  const redeemBalance = effectiveLoyalty?.balance ?? 0;
  const showLoyaltyRedeem = !!(effectiveLoyalty?.enabled && effectivePhone && redeemBalance > 0);
  const redeemValuePerPoint = effectiveLoyalty?.redeemValuePerPoint ?? 0;
  const minRedeemPoints = effectiveLoyalty?.minRedeemPoints ?? 0;
  // Cap max redeemable points to what the bill can absorb (prevent burning points with no value)
  const maxRedeemByBill = redeemValuePerPoint > 0 ? Math.floor(grandTotal / redeemValuePerPoint) : 0;
  const maxRedeemPoints = Math.min(redeemBalance, maxRedeemByBill);
  const redeemParsed = parseInt(redeemPoints, 10) || 0;
  const redeemDiscount = redeemParsed > 0 ? redeemParsed * redeemValuePerPoint : 0;

  // ── Refetch bill (session-only) ─────────────────────────────────────────────
  const refetchBill = useCallback(async () => {
    if (!isSession) return;
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/tables/${table.tableId}/bill`);
      setBill(data);
    } catch {
      // Ignore — user sees stale total until next action
    }
  }, [isSession, restaurantId, table.tableId]);

  // Lucky-bill preview: will the next settle be the free one? (show ₹0 up-front)
  const [luckyFree, setLuckyFree] = useState(false);
  useEffect(() => {
    if (!isSession || !restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/lucky-bill/next`)
      .then(({ data }) => setLuckyFree(!!data?.nextIsFree))
      .catch(() => setLuckyFree(false));
  }, [isSession, restaurantId]);

  // ── Mount fetch — parent passes bill={null}; self-populate on open (session) ─
  useEffect(() => {
    if (isSession && !initialBill) {
      refetchBill();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // run once on mount

  // ── Apply discount ──────────────────────────────────────────────────────────
  async function applyDiscount(preset) {
    setApplyingDiscount(true);
    setError('');
    // Mutual exclusivity: discount clears redeem points AND offer selection
    setRedeemPoints('');
    setSelectedOfferId(null);
    try {
      if (isSession && isHubOrigin()) {
        // Offline. POST /tables/:id/discount mutates a SESSION, and the hub serves reads
        // and the op-log — not session writes — so that call cannot land. The discount
        // instead travels in the bill_done op at settle (handleSettle below) and is
        // applied server-side at replay by markBillDone, onto the same
        // `session.manualDiscount` the online endpoint writes.
        //
        // Held in local state exactly as cart/order mode already does, and the total on
        // screen is recomputed from it so the captain sees the discounted figure BEFORE
        // taking the money — otherwise they would apply a discount, watch nothing
        // change, and collect the wrong amount.
        setManualDiscount(preset);
      } else if (isSession) {
        await axios.post(`/restaurants/${restaurantId}/tables/${table.tableId}/discount`, {
          name: preset.name,
          type: preset.type,
          value: preset.value,
          ...(preset.maxAmount != null ? { maxAmount: preset.maxAmount } : {}),
        });
        // POST returns { ok, manualDiscount } — always refetch for live breakdown
        await refetchBill();
      } else {
        // cart/order mode: store locally for onConfirm, no server call
        setManualDiscount(preset);
      }
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to apply discount');
    } finally {
      setApplyingDiscount(false);
      setPicker(null);
    }
  }

  // Free-form manual discount entered in the picker (₹ or %).
  function applyCustomDiscount() {
    const v = Number(customDiscValue);
    if (!(v > 0)) return;
    if (customDiscType === 'percentage' && v > 100) return;
    applyDiscount({ name: 'Discount', type: customDiscType, value: v });
    setCustomDiscValue('');
  }

  // ── Save customer details (open session) ────────────────────────────────────
  // Recognize a returning customer once a valid mobile is entered — prefill the name.
  useEffect(() => {
    // Not table-only: a Flash counter bill recognises a returning customer the same way.
    if (!restaurantId || !isValidPhone(custPhone)) { setRecognizedCust(null); return; }
    let cancelled = false;
    axios
      .get(`/restaurants/${restaurantId}/customers/by-phone`, { params: { phone: custPhone.trim() } })
      .then(({ data }) => {
        if (cancelled) return;
        if (data?.found) {
          setRecognizedCust(data);
          if (data.name) setCustName((prev) => (prev.trim() ? prev : data.name));
        } else setRecognizedCust(null);
      })
      .catch(() => { if (!cancelled) setRecognizedCust(null); });
    return () => { cancelled = true; };
  }, [custPhone, restaurantId]);

  // ── Type-ahead: search saved customers by name OR phone as the user types ────
  useEffect(() => {
    const q = custQuery.trim();
    if (!restaurantId || q.length < 2) { setCustMatches([]); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      axios
        .get(`/restaurants/${restaurantId}/customers/search`, { params: { q } })
        .then(({ data }) => { if (!cancelled) setCustMatches(data?.items || []); })
        .catch(() => { if (!cancelled) setCustMatches([]); });
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [custQuery, restaurantId]);

  // Fill both fields from a picked suggestion and close the dropdown.
  function pickCustomer(c) {
    setCustName(c.name || '');
    setCustPhone(c.phone || '');
    setCustMatches([]);
    setShowCustDropdown(false);
  }

  async function saveCustomer() {
    if (savingCust || (!custName.trim() && !custPhone.trim())) return;
    if (custPhone.trim() && !isValidPhone(custPhone)) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    // Order mode (takeaway) has no session to patch — capture locally and send it with
    // the settle call (server saves it onto the order).
    if (!isSession) {
      setOrderCust({ name: custName.trim(), phone: custPhone.trim() });
      setEbillWantPhone(false);
      setShowCustForm(false);
      setError('');
      return;
    }
    setSavingCust(true);
    setError('');
    try {
      await axios.patch(`/restaurants/${restaurantId}/tables/${table.tableId}/session-guest`, {
        customerName: custName.trim(),
        customerPhone: custPhone.trim(),
      });
      await refetchBill();
      setShowCustForm(false);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to save customer details');
    } finally {
      setSavingCust(false);
    }
  }

  // ── Split helpers ───────────────────────────────────────────────────────────
  const splitSum = useMemo(
    () => splitRows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0),
    [splitRows]
  );
  const splitRemaining = payableTotal - splitSum;
  const splitBalanced = Math.abs(splitRemaining) < TOL;

  function updateSplitRow(idx, field, val) {
    setSplitRows((rows) => rows.map((r, i) => (i === idx ? { ...r, [field]: val } : r)));
  }
  function addSplitRow() {
    setSplitRows((rows) => [...rows, { method: 'cash', amount: '' }]);
  }
  function removeSplitRow(idx) {
    setSplitRows((rows) => rows.filter((_, i) => i !== idx));
  }

  // ── Primary action ──────────────────────────────────────────────────────────
  const canSettle = payMode !== 'split' || splitBalanced;
  const [ebillWantPhone, setEbillWantPhone] = useState(false);

  // BUG-026: e-bill asked for a number we may already have. When the box opens
  // with a name but no number, look the name up among saved customers: one match
  // with a number fills it in; several open the pick-list instead of guessing.
  const autoPhoneTriedRef = useRef('');
  useEffect(() => {
    if (!ebillWantPhone || !restaurantId) return;
    const name = custName.trim();
    if (custPhone.trim() || name.length < 2 || autoPhoneTriedRef.current === name) return;
    autoPhoneTriedRef.current = name;
    let cancelled = false;
    axios
      .get(`/restaurants/${restaurantId}/customers/search`, { params: { q: name } })
      .then(({ data }) => {
        if (cancelled) return;
        const withPhone = (data?.items || []).filter((c) => c.phone);
        const exact = withPhone.filter((c) => (c.name || '').trim().toLowerCase() === name.toLowerCase());
        if (exact.length === 1) {
          setCustPhone((p) => (p.trim() ? p : exact[0].phone));
          setError(''); // the "add the number" prompt is answered
        }
        else if (withPhone.length) { setCustMatches(withPhone); setShowCustDropdown(true); }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ebillWantPhone, restaurantId, custName, custPhone]);

  async function handleSettle(print = true, ebill = false) {
    if (!canSettle || settling) return;
    // An e-bill needs BOTH a name and a number: the number to send it to, the name so the
    // message and the customer record are not anonymous. Read what is currently TYPED in
    // the in-sheet form as well as what was already saved, so the cashier does not have to
    // press "Save customer" and then tap e-bill a second time.
    // The box is seeded from the captured customer, so what is typed there is the
    // freshest value — an edit must win over the punch-time one.
    const ebillName = (custName || effectiveName || '').trim();
    const ebillPhone = (custPhone || effectivePhone || '').trim();
    if (ebill) {
      if (!ebillName || !ebillPhone) {
        setEbillWantPhone(true);
        setShowCustForm(true);
        setError(
          !ebillName && !ebillPhone ? 'Add the customer’s name and mobile number to send the e-bill.'
            : !ebillName ? 'Add the customer’s name to send the e-bill.'
              : 'Add the customer’s mobile number to send the e-bill.',
        );
        return;
      }
      if (!isValidPhone(ebillPhone)) {
        setEbillWantPhone(true);
        setShowCustForm(true);
        setError('Enter a valid 10-digit mobile number.');
        return;
      }
    }
    setSettling(true);
    setError('');
    try {
      let body;
      if (payMode === 'split') {
        body = {
          paymentSplits: splitRows.map((r) => ({
            method: r.method,
            amount: parseFloat(r.amount) || 0,
          })),
        };
      } else {
        body = { paymentMethod: payMode };
      }

      // Include loyalty redeem points if any were entered (and no offer selected)
      if (showLoyaltyRedeem && redeemParsed > 0 && !offerSelected) {
        body = { ...body, loyaltyRedeemPoints: redeemParsed };
      }

      // "Settle" (no print) → tell the server to skip the bill receipt.
      // Default (Settle & print) sends nothing, so existing behavior is unchanged.
      if (!print) body = { ...body, print: false };
      if (ebill) body = { ...body, sendEbill: true };
      // Order mode (takeaway) has no session — send the captured customer with the settle
      // so the server saves it onto the order (and uses it for the receipt + e-bill).
      if (!isSession) {
        // Preserve the customer name on settle — prefer a freshly-typed one, else the
        // name already captured at punch (passed in), so the receipt/e-bill keep it.
        const settleName = ebill ? ebillName : (orderCust?.name || customerNameProp);
        const settlePhone = ebill ? ebillPhone : effectivePhone.trim();
        if (settleName) body = { ...body, customerName: settleName };
        if (settlePhone) body = { ...body, customerPhone: settlePhone };
      } else if (ebill && (billCustName !== ebillName || billCustPhone !== ebillPhone)) {
        // Session settles read the customer off the session, so a freshly-typed one has
        // to land there before bill-done builds the e-bill.
        await axios.patch(`/restaurants/${restaurantId}/tables/${table.tableId}/session-guest`, {
          customerName: ebillName,
          customerPhone: ebillPhone,
        });
      }

      if (isSession) {
        // Session mode: when an offer is selected, send offerId/offerCode directly to
        // bill-done. The server resolves and validates the discount authoritatively via
        // resolveAppliedOffer and applies it as a session-level manualDiscount
        // (replacedOffer:true) so it is subtracted ONCE, session-wide, without risk of
        // double-counting across multiple orders.
        if (offerSelected) {
          body = {
            ...body,
            ...(selectedOfferId ? { offerId: selectedOfferId } : {}),
            ...(promoCode && !selectedOfferId ? { offerCode: promoCode } : {}),
          };
        } else if (manualDiscount && isHubOrigin()) {
          // Offline: the discount could not be written to the session when the staffer
          // applied it (see applyDiscount above), so it rides here and markBillDone puts
          // it on the session at replay. Only offline — online it is already on the
          // session and re-sending it would be a second source of truth.
          body = {
            ...body,
            manualDiscount: {
              name: manualDiscount.name,
              type: manualDiscount.type,
              value: manualDiscount.value,
              ...(manualDiscount.maxAmount != null ? { maxAmount: manualDiscount.maxAmount } : {}),
            },
          };
        }
        const { data: settleRes } = await axios.post(`/restaurants/${restaurantId}/tables/${table.tableId}/bill-done`, body);
        if (settleRes?.luckyBill) {
          window.alert('90TH CUSTOMER!\n\nThis order is FREE — collect ₹0 from the customer.');
        }
        // ONLINE the server prints this bill: markBillDone builds the session invoice
        // and queues it to the table's area printer. During an outage that never runs,
        // and until 2026-09-04 a shop settling a table offline simply got no bill —
        // the customer paid and walked away with nothing.
        //
        // Only on the hub, and only through its relay: an automatic print has no user
        // gesture behind it, so falling through to Web Bluetooth would pop a pairing
        // dialog over the till on every settle. Same rule as the offline KOT.
        //
        // `print` is the staffer's own choice — "Settle" means no paper, "Settle &
        // print" means paper — and it is honoured here exactly as the server honours
        // `body.print` when it is online.
        //
        // Not awaited into the settle's own success: the table is already closed and a
        // jammed printer must not make a completed settle look like a failure.
        if (print && isHubOrigin()) {
          printThroughHubOnly({ restaurant, bill, type: 'invoice' }).catch(() => {});
        }
        onSettled?.();
      } else {
        // cart/order mode: hand off to parent; no HTTP call here.
        // When offer is selected: pass null for manualDiscount, pass offer info as third arg.
        // When no offer: pass manualDiscount as before (backward-compatible).
        const offerPayload = offerSelected
          ? { offerId: selectedOfferId, offerCode: promoCode || undefined }
          : null;
        onConfirm?.(body, offerSelected ? null : manualDiscount, offerPayload);
      }
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to settle bill');
    } finally {
      setSettling(false);
    }
  }

  // Print the bill WITHOUT settling/collecting payment — mainly for delivery/takeaway,
  // where the customer or rider gets the bill before paying. Session mode prints the live
  // invoice via the configured printer; cart/order mode (no server order yet) prints a
  // draft from the current cart client-side (browser print — works on any printer).
  async function handlePrintBill() {
    if (printing) return;
    setPrinting(true);
    setError('');
    try {
      if (isSession) {
        if (!bill) throw new Error('No bill to print yet.');
        await dispatchPrint({ restaurant, bill, type: 'invoice', source: 'bill-print' });
      } else {
        const items = (lineItems || []).map((li) => ({
          name: li.name,
          quantity: li.quantity,
          price: li.price,
          variantLabel: li.variantLabel,
          selectedModifiers: li.selectedModifiers,
          instructions: li.instructions,
        }));
        if (!items.length) throw new Error('Add items to the order first.');
        const draft = {
          orderNumber: '',
          items,
          subtotal: Number(propTotal) || 0,
          total: Number(propTotal) || 0,
          customerName: orderCust?.name || undefined,
          customerPhone: effectivePhone || undefined,
          isTakeaway: true,
          orderType: 'counter',
          createdAt: new Date().toISOString(),
        };
        printOrderReceiptViaBrowser(draft, await withLogoPrint(restaurant), 'bill');
      }
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not print the bill.');
    } finally {
      setPrinting(false);
    }
  }

  // ── Offer selection helpers ─────────────────────────────────────────────────
  function selectOffer(offerId) {
    // Mutual exclusivity: selecting an offer clears manualDiscount + redeemPoints
    setManualDiscount(null);
    setRedeemPoints('');
    setPromoError('');
    setSelectedOfferId(offerId);
  }

  function clearOffer() {
    setSelectedOfferId(null);
    setPromoCode('');
    setPromoError('');
  }

  function applyPromoCode() {
    const code = promoCode.trim().toUpperCase();
    if (!code) return;
    const match = (offers || []).find(
      (o) => o.code && o.code.toUpperCase() === code
    );
    if (!match) {
      setPromoError('Code not found');
      return;
    }
    setPromoError('');
    selectOffer(match._id);
  }

  // ── UPI QR visibility ───────────────────────────────────────────────────────
  const showUpiQr =
    upiId &&
    (payMode === 'upi' ||
      (payMode === 'split' && splitRows.some((r) => r.method === 'upi')));

  const upiAmount =
    payMode === 'upi'
      ? payableTotal
      : splitRows.filter((r) => r.method === 'upi').reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-md rounded-t-2xl max-sm:rounded-t-[28px] sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        style={{ maxHeight: '92dvh' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settle-sheet-title"
      >
        {/* Grab handle — mobile only */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <span className="h-1.5 w-10 rounded-full bg-gray-200" aria-hidden="true" />
        </div>
        {/* ── Header ─────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-4 py-3 max-sm:pt-1 border-b border-gray-100">
          <div>
            <div id="settle-sheet-title" className="text-base font-black text-gray-900">
              Settle — Spot {table.tableNumber}
            </div>
            {(() => {
              const cName = isSession ? billCustName : (orderCust?.name || customerNameProp);
              const cPhone = isSession ? billCustPhone : (orderCust?.phone || customerPhoneProp);
              return (cName || cPhone) ? (
                <div className="text-xs text-gray-500 mt-0.5">
                  {[cName, cPhone].filter(Boolean).join(' · ')}
                </div>
              ) : null;
            })()}
          </div>
          <button
            onClick={onClose}
            aria-label="Close settle sheet"
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            style={{ minWidth: 36, minHeight: 36 }}
          >
            <XIcon className="w-4 h-4" />
          </button>
        </div>

        {/* ── Scrollable body ─────────────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto">

          {/* ── OFFERS block — above discount presets (hidable per store) ── */}
          {showOffersBlock && evaluatedOffers.length > 0 && (
            <div className="px-4 pt-3 pb-1">
              <div className="border border-amber-200 bg-amber-50 rounded-xl p-3">
                {/* Header */}
                <div className="flex items-center gap-1.5 mb-2">
                  <TagIcon className="w-3.5 h-3.5 text-amber-600" />
                  <span className="text-xs font-black text-amber-800 uppercase tracking-wide">
                    Offers
                  </span>
                </div>

                {/* Offer chips — one per eligible offer */}
                <div className="flex flex-col gap-1.5">
                  {evaluatedOffers.filter((r) => r.eligible).map((row) => {
                    const isSelected = selectedOfferId === row.offerId;
                    return (
                      <button
                        key={row.offerId}
                        onClick={() => {
                          if (isSelected) {
                            clearOffer();
                          } else {
                            selectOffer(row.offerId);
                          }
                        }}
                        aria-pressed={isSelected}
                        aria-label={`${row.label} offer`}
                        className={`flex items-center justify-between w-full rounded-lg px-3 py-2.5 text-sm font-black transition-all border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 ${
                          isSelected
                            ? 'border-amber-500 bg-amber-100 ring-2 ring-amber-400 ring-offset-1 text-amber-900'
                            : 'border-amber-200 bg-white text-amber-800 hover:border-amber-400 hover:bg-amber-50'
                        }`}
                        style={{ minHeight: 44 }}
                      >
                        <span>{row.label}</span>
                        <span className="flex items-center gap-1 text-emerald-700 tabular-nums font-black">
                          {isSelected && <CheckSmallIcon className="w-3.5 h-3.5" />}
                          {row.discountPreview > 0 && `−₹${row.discountPreview}`}
                        </span>
                      </button>
                    );
                  })}

                  {/* Live-but-locked offers — shown greyed with the reason they don't yet
                      apply (e.g. "Add ₹400 more", "Add Combo Toast"), so the cashier can see
                      which offers exist and how to unlock them. Expired / inactive offers
                      (active === false) and auto-applied price_override offers stay hidden. */}
                  {evaluatedOffers
                    .filter((r) => r.active && !r.eligible && r.type !== 'price_override')
                    .map((row) => (
                      <div
                        key={row.offerId}
                        aria-label={`${row.label} — locked`}
                        className="flex items-center justify-between w-full rounded-lg px-3 py-2 text-sm border border-dashed border-gray-200 bg-gray-50 text-gray-400"
                        style={{ minHeight: 40 }}
                      >
                        <span className="font-bold truncate">{row.label}</span>
                        {row.reason && (
                          <span className="flex-none ml-2 text-xs font-bold text-gray-400">{row.reason}</span>
                        )}
                      </div>
                    ))}
                </div>

                {/* Promo code input */}
                <div className="flex items-center gap-2 mt-2.5">
                  <input
                    id="promo-code-input"
                    type="text"
                    aria-label="Promo code"
                    placeholder="Promo code"
                    value={promoCode}
                    onChange={(e) => {
                      setPromoCode(e.target.value);
                      setPromoError('');
                    }}
                    className="flex-1 border border-amber-200 bg-white rounded-lg px-3 text-sm text-gray-900 uppercase placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-amber-400"
                    style={{ minHeight: 40 }}
                    autoComplete="off"
                  />
                  <button
                    onClick={applyPromoCode}
                    aria-label="Apply promo code"
                    className="flex-none bg-amber-500 text-white text-xs font-black rounded-lg px-3 py-2 hover:bg-amber-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
                    style={{ minHeight: 40 }}
                  >
                    Apply
                  </button>
                </div>
                {promoError && (
                  <p className="text-xs text-red-600 mt-1">{promoError}</p>
                )}

                {/* Live offer discount preview when selected */}
                {selectedOfferRow && (
                  <div className="mt-2 flex items-center justify-between text-xs text-emerald-700">
                    <span className="font-semibold">{selectedOfferRow.label} applied</span>
                    {selectedOfferRow.discountPreview > 0 && (
                      <span className="font-black tabular-nums">−₹{selectedOfferRow.discountPreview}</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── Apply Discount / Misc charge chips ──────────────────── */}
          <div className="relative px-4 pt-3 pb-1">
            <div className="flex gap-2">
              {/* Discount chip — disabled when an offer is selected (mutual exclusivity) */}
              <button
                onClick={() => setPicker(picker === 'discount' ? null : 'discount')}
                disabled={applyingDiscount || offerSelected}
                aria-label="Discount"
                className="flex items-center gap-1.5 bg-green-50 border border-green-200 text-green-700 rounded-lg px-3 py-1.5 text-xs font-black disabled:opacity-50 transition-colors hover:bg-green-100"
                style={{ minHeight: 36 }}
              >
                <PlusIcon className="w-3 h-3" />
                Discount
              </button>
              {/* Misc charge chip — hidden until a session-charge endpoint exists.
                  Charges must be added at order time via ItemGridCart.
                  TODO: restore when POST /tables/:id/charge is implemented. */}
            </div>

            {/* Discount picker */}
            {picker === 'discount' && (
              <PickerPanel title="Apply discount" onClose={() => setPicker(null)}>
                {discounts.length === 0 && (
                  <p className="text-xs text-gray-500 px-2 py-1">No discount presets configured.</p>
                )}
                {discounts.map((d, i) => (
                  <PresetRow
                    key={i}
                    label={d.name}
                    meta={
                      d.type === 'percent'
                        ? `${d.value}%${d.maxAmount ? ` · max ₹${d.maxAmount}` : ''}`
                        : rupee(d.value)
                    }
                    onClick={() => applyDiscount(d)}
                  />
                ))}

                {/* Custom (manual) discount — always available */}
                <div className={`px-2 pt-2 ${discounts.length > 0 ? 'mt-1 border-t border-slate-100' : ''}`}>
                  <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-1.5">Custom discount</div>
                  <div className="flex items-center gap-1.5">
                    <div className="flex bg-slate-100 rounded-lg p-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setCustomDiscType('fixed')}
                        aria-pressed={customDiscType === 'fixed'}
                        className={`px-2.5 py-1 rounded-md text-sm font-black ${customDiscType === 'fixed' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
                      >
                        ₹
                      </button>
                      <button
                        type="button"
                        onClick={() => setCustomDiscType('percentage')}
                        aria-pressed={customDiscType === 'percentage'}
                        className={`px-2.5 py-1 rounded-md text-sm font-black ${customDiscType === 'percentage' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
                      >
                        %
                      </button>
                    </div>
                    <input
                      type="number"
                      min="0"
                      value={customDiscValue}
                      onChange={(e) => setCustomDiscValue(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') applyCustomDiscount(); }}
                      placeholder={customDiscType === 'percentage' ? 'Percent' : 'Amount'}
                      aria-label="Custom discount value"
                      className="flex-1 min-w-0 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-slate-800 outline-none focus:border-blue-400"
                    />
                    <button
                      type="button"
                      onClick={applyCustomDiscount}
                      aria-label="Apply custom discount"
                      disabled={applyingDiscount || !(Number(customDiscValue) > 0) || (customDiscType === 'percentage' && Number(customDiscValue) > 100)}
                      className="shrink-0 bg-blue-600 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg px-3 py-1.5 text-sm font-bold hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              </PickerPanel>
            )}

            {/* Misc charge picker omitted — no session-charge endpoint yet. */}
          </div>

          {/* ── Loyalty Redeem control ────────────────────────────────── */}
          {showLoyaltyRedeem && (
            <div className="px-4 pt-2 pb-1">
              <div className="border border-amber-200 bg-amber-50 rounded-xl p-3">
                {/* Header row: label + balance badge */}
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    {/* Coin/gift SVG icon — no emoji */}
                    <svg
                      className="w-3.5 h-3.5 text-amber-600"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <path d="M12 6v6l4 2" />
                    </svg>
                    <span className="text-xs font-black text-amber-800 uppercase tracking-wide">
                      Redeem Points
                    </span>
                  </div>
                  <span className="text-xs font-bold text-amber-700 bg-amber-100 border border-amber-200 rounded-lg px-2 py-0.5 tabular-nums">
                    Balance: {redeemBalance} pts
                  </span>
                </div>

                {/* Input row */}
                <div className="flex items-center gap-2">
                  <input
                    id="loyalty-redeem-input"
                    type="number"
                    aria-label="Redeem points"
                    min={minRedeemPoints}
                    max={maxRedeemPoints}
                    step={1}
                    value={redeemPoints}
                    onChange={(e) => {
                      // Mutual exclusivity: entering redeem clears manual discount + offer
                      if (manualDiscount) setManualDiscount(null);
                      if (selectedOfferId) setSelectedOfferId(null);
                      setRedeemPoints(e.target.value);
                    }}
                    placeholder={`${minRedeemPoints}–${maxRedeemPoints} pts`}
                    className="flex-1 border border-amber-300 bg-white rounded-lg px-3 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400 tabular-nums"
                    style={{ minHeight: 40 }}
                  />
                  {/* Live −₹ preview */}
                  {redeemDiscount > 0 && (
                    <span
                      className="text-sm font-black text-green-700 tabular-nums whitespace-nowrap"
                      aria-label={`Discount: minus rupees ${redeemDiscount}`}
                    >
                      −₹{redeemDiscount}
                    </span>
                  )}
                </div>

                {/* Helper text */}
                <p className="text-xs text-amber-600 mt-1.5">
                  {minRedeemPoints > 0 && `Min ${minRedeemPoints} pts · `}
                  1 pt = ₹{redeemValuePerPoint}
                </p>
              </div>
            </div>
          )}

          {/* ── Customer details — collapsible add when none captured (session or takeaway) ─── */}
          {(((isSession
              ? (!billCustName && !billCustPhone)
              : (!orderCust && !customerPhoneProp && !customerNameProp)) || ebillWantPhone)) && (
            <div className="px-4 pt-1 pb-1">
              {!showCustForm ? (
                <button
                  onClick={() => setShowCustForm(true)}
                  aria-label="Add customer details"
                  className="flex items-center gap-1.5 bg-blue-50 border border-blue-200 text-blue-700 rounded-lg px-3 py-1.5 text-xs font-black hover:bg-blue-100 transition-colors"
                  style={{ minHeight: 36 }}
                >
                  <PlusIcon className="w-3 h-3" />
                  Add customer details
                </button>
              ) : (
                <div className="border border-gray-200 rounded-xl p-2.5 bg-gray-50">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-black text-gray-700 uppercase tracking-wide">Customer</span>
                    <button
                      onClick={() => setShowCustForm(false)}
                      aria-label="Close customer form"
                      className="p-1 rounded-lg text-gray-400 hover:text-gray-700 transition-colors"
                      style={{ minWidth: 28, minHeight: 28 }}
                    >
                      <XIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="relative flex gap-2">
                    <input
                      className="flex-1 border border-gray-200 rounded-lg px-3 text-sm text-gray-900 outline-none focus:ring-2 focus:ring-blue-400"
                      style={{ minHeight: 40 }}
                      placeholder="Customer name"
                      value={custName}
                      onChange={(e) => { setCustName(e.target.value); setCustQuery(e.target.value); setShowCustDropdown(true); }}
                      onFocus={() => { if (custName.trim().length >= 2) { setCustQuery(custName); setShowCustDropdown(true); } }}
                      onBlur={() => setTimeout(() => setShowCustDropdown(false), 150)}
                      aria-label="Customer name"
                      autoComplete="off"
                    />
                    <input
                      className="flex-1 border border-gray-200 rounded-lg px-3 text-sm text-gray-900 outline-none focus:ring-2 focus:ring-blue-400"
                      style={{ minHeight: 40 }}
                      placeholder="Mobile number"
                      value={custPhone}
                      onChange={(e) => { setCustPhone(e.target.value); setCustQuery(e.target.value); setShowCustDropdown(true); }}
                      onFocus={() => { if (custPhone.trim().length >= 2) { setCustQuery(custPhone); setShowCustDropdown(true); } }}
                      onBlur={() => setTimeout(() => setShowCustDropdown(false), 150)}
                      aria-label="Mobile number"
                      inputMode="tel"
                      autoComplete="off"
                    />
                    {/* Type-ahead suggestions — pick to fill name + number */}
                    {showCustDropdown && custMatches.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 z-30 overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg" style={{ maxHeight: 224 }}>
                        {custMatches.map((c, i) => (
                          <button
                            key={`${c.phone}-${i}`}
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); pickCustomer(c); }}
                            className="block w-full border-b border-gray-100 px-3 py-2 text-left transition-colors last:border-0 hover:bg-blue-50"
                          >
                            <div className="truncate text-sm font-semibold text-gray-900">{c.name || 'No name'}</div>
                            <div className="truncate text-xs text-gray-500">
                              {c.phone || '—'}
                              {c.totalOrders ? ` · ${c.totalOrders} orders` : ''}
                              {c.loyaltyPoints ? ` · ${c.loyaltyPoints} pts` : ''}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {custPhone.trim() && !isValidPhone(custPhone) && (
                    <p className="mt-1 text-xs font-semibold text-red-600">Enter a valid 10-digit mobile number.</p>
                  )}
                  {recognizedCust && (
                    <p className="mt-1 text-xs font-semibold text-green-700">
                      Returning customer{recognizedCust.totalOrders ? ` · ${recognizedCust.totalOrders} orders` : ''}
                      {recognizedCust.loyaltyPoints ? ` · ${recognizedCust.loyaltyPoints} pts` : ''}
                    </p>
                  )}
                  <button
                    onClick={saveCustomer}
                    disabled={savingCust || (!custName.trim() && !custPhone.trim())}
                    className="mt-2 w-full bg-blue-600 disabled:opacity-50 text-white rounded-lg py-2 text-sm font-black hover:bg-blue-700 transition-colors"
                    style={{ minHeight: 40 }}
                  >
                    {savingCust ? 'Saving…' : 'Save customer'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ── Bill lines ──────────────────────────────────────────── */}
          <div className="px-4 pt-2 pb-1">
            {/* Items — session: flattened from bill.orders; cart/order: from lineItems prop */}
            {isSession
              // One row per dish, not one per punch — matches the printed bill.
              ? mergeBillLines((bill?.orders ?? []).flatMap((o) => o.items ?? [])).map((item, i) => (
                  <div key={i} className="flex justify-between py-1 border-b border-gray-50">
                    <span className="text-sm text-gray-700">
                      {item.quantity} × {item.name}
                    </span>
                    <span className="text-sm text-gray-700 tabular-nums">
                      {rupee(item.quantity * item.price)}
                    </span>
                  </div>
                ))
              : (lineItems ?? []).map((item, i) => (
                  <div key={i} className="flex justify-between py-1 border-b border-gray-50">
                    <span className="text-sm text-gray-700">
                      {item.quantity} × {item.name}
                    </span>
                    <span className="text-sm text-gray-700 tabular-nums">
                      {rupee(item.quantity * item.price)}
                    </span>
                  </div>
                ))
            }

            {/* Subtotal (session-only; cart shows total directly) */}
            {isSession && (
              <div className="flex justify-between py-1.5 mt-1">
                <span className="text-xs text-gray-500">Subtotal</span>
                <span className="text-xs text-gray-500 tabular-nums">{rupee(breakdown.rawSubtotal)}</span>
              </div>
            )}

            {/* Offer discount already baked into the orders at punch (session-only). Hidden
                when a settle offer is selected — that REPLACES per-order offers, so showing
                both would double-count (the selected offer is previewed on its own line). */}
            {isSession && breakdown.offerDiscountTotal > 0 && previewOfferDiscount === 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-green-700">Offer discount</span>
                <span className="text-xs text-green-700 tabular-nums">−{rupee(breakdown.offerDiscountTotal)}</span>
              </div>
            )}

            {/* Offer being applied now at settle — previewed (session-only). Replaces any
                punch-time offer above; net total already reflects the delta in payableTotal. */}
            {isSession && previewOfferDiscount > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-emerald-700">{selectedOfferRow.label}</span>
                <span className="text-xs text-emerald-700 tabular-nums">−{rupee(previewOfferDiscount)}</span>
              </div>
            )}

            {/* Manual discount — session: from breakdown; cart/order: from local state */}
            {isSession && breakdown.manualDiscountAmount > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-green-700">
                  Discount{bill?.manualDiscount?.presetName ? ` (${bill.manualDiscount.presetName})` : ''}
                </span>
                <span className="text-xs text-green-700 tabular-nums">−{rupee(breakdown.manualDiscountAmount)}</span>
              </div>
            )}
            {!isSession && manualDiscount && !offerSelected && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-green-700">
                  Discount{manualDiscount.name ? ` (${manualDiscount.name})` : ''}
                </span>
                {manualDiscountPreview > 0 && (
                  <span className="text-xs text-green-700 tabular-nums">−{rupee(manualDiscountPreview)}</span>
                )}
              </div>
            )}
            {/* Auto-applied combos (cart/order mode) — already baked into `total` */}
            {!isSession && appliedCombosProp.map((c) => (
              <div key={c.offerId} className="flex justify-between py-0.5">
                <span className="text-xs text-emerald-700">{c.label}{c.sets > 1 ? ` ×${c.sets}` : ''}</span>
                <span className="text-xs text-emerald-700 tabular-nums">−{rupee(c.discountAmount)}</span>
              </div>
            ))}
            {/* Offer discount preview in cart/order mode */}
            {!isSession && offerSelected && selectedOfferRow && selectedOfferRow.discountPreview > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-emerald-700">
                  {selectedOfferRow.label}
                </span>
                <span className="text-xs text-emerald-700 tabular-nums">−{rupee(selectedOfferRow.discountPreview)}</span>
              </div>
            )}

            {/* Charges (session-only) */}
            {isSession && (breakdown.charges ?? []).map((c, i) => (
              <div key={i} className="flex justify-between py-0.5">
                <span className="text-xs text-gray-600">{c.name}</span>
                <span className="text-xs text-gray-600 tabular-nums">+{rupees2(c.amount)}</span>
              </div>
            ))}

            {/* GST — session mode reads the server's breakdown; cart/order mode had no
                tax line at all, so a counter bill never showed what tax it contained. */}
            {isSession && breakdown.totalTax > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-gray-500">
                  GST ({breakdown.cgstPercent}% CGST + {breakdown.sgstPercent}% SGST)
                </span>
                <span className="text-xs text-gray-500 tabular-nums">{rupees2(breakdown.totalTax)}</span>
              </div>
            )}
            {!isSession && payableGst && (
              <>
                <div className="flex justify-between py-0.5">
                  <span className="text-xs text-gray-500">Taxable value</span>
                  <span className="text-xs text-gray-500 tabular-nums">{rupees2(payableGst.taxable)}</span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-xs text-gray-500">
                    GST ({payableGst.half}% CGST + {payableGst.half}% SGST)
                  </span>
                  <span className="text-xs text-gray-500 tabular-nums">{rupees2(payableGst.totalTax)}</span>
                </div>
                {payableGst.exempt > 0 && (
                  <div className="flex justify-between py-0.5">
                    <span className="text-xs text-gray-500">GST-exempt items</span>
                    <span className="text-xs text-gray-500 tabular-nums">{rupees2(payableGst.exempt)}</span>
                  </div>
                )}
              </>
            )}

            {/* Round-off (session-only) */}
            {isSession && breakdown.roundOff !== 0 && breakdown.roundOff != null && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-gray-400">Round-off</span>
                <span className="text-xs text-gray-400 tabular-nums">
                  {breakdown.roundOff > 0 ? '+' : ''}{Number(breakdown.roundOff).toFixed(2)}
                </span>
              </div>
            )}

            {luckyFree && (
              <div className="mt-2 flex items-center justify-between rounded-lg bg-green-50 px-3 py-2">
                <span className="text-sm font-bold text-green-700">90th Customer — this order is FREE</span>
                <span className="text-xs font-semibold text-green-600 tabular-nums">−{rupee(grandTotal)}</span>
              </div>
            )}

            {/* Total */}
            <div className="flex justify-between items-baseline pt-2 border-t-2 border-dashed border-gray-200 mt-1">
              <span className="text-base font-black text-gray-900">Total</span>
              {luckyFree ? (
                <span className="flex items-baseline gap-2">
                  <span className="text-sm text-gray-400 line-through tabular-nums">{rupee(grandTotal)}</span>
                  <span className="text-xl font-black text-green-600 tabular-nums">{rupee(0)}</span>
                </span>
              ) : payableTotal < preOfferTotal ? (
                <span className="flex items-baseline gap-2">
                  <span className="text-sm text-gray-400 line-through tabular-nums">{rupee(preOfferTotal)}</span>
                  <span className="text-xl font-black text-gray-900 tabular-nums">{rupee(payableTotal)}</span>
                </span>
              ) : (
                <span className="text-xl font-black text-gray-900 tabular-nums">{rupee(payableTotal)}</span>
              )}
            </div>
          </div>

          {/* ── Payment method chips ─────────────────────────────────── */}
          <div className="px-4 pt-3 pb-1">
            <div className="text-xs font-black text-gray-500 uppercase tracking-wide mb-2">Payment</div>
            <div className="flex gap-1.5">
              {['cash', 'upi', 'card', 'split'].map((m) => (
                <button
                  key={m}
                  onClick={() => setPayMode(m)}
                  aria-label={METHOD_LABELS[m] || m}
                  aria-pressed={payMode === m}
                  className={`flex-1 rounded-xl max-sm:rounded-2xl py-2 max-sm:py-3 text-sm font-black transition-all border max-sm:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60
                    ${payMode === m
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-gray-200 bg-white text-gray-900 hover:bg-gray-50'
                    }`}
                  style={{ minHeight: 44 }}
                >
                  {METHOD_LABELS[m] || m}
                </button>
              ))}
            </div>
          </div>

          {/* ── Cash received → change to return (flags.cashTendered) ─── */}
          {cashTenderedOn && payMode === 'cash' && payableTotal > 0 && (
            <div className="px-4 pt-2 pb-1">
              <div className="rounded-2xl border border-gray-200 bg-gray-50 p-3">
                <label
                  htmlFor="cash-received"
                  className="block text-xs font-black text-gray-500 uppercase tracking-wide mb-2"
                >
                  Cash received
                </label>
                {/* One tap for the note the customer is most likely to hand over. */}
                <div className="flex gap-1.5 mb-2">
                  {tenderChips.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setCashTendered(String(amt))}
                      aria-pressed={cashTendered === String(amt)}
                      className={`flex-1 rounded-xl py-2 text-sm font-black tabular-nums transition-all border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60
                        ${cashTendered === String(amt)
                          ? 'border-blue-600 bg-blue-50 text-blue-700'
                          : 'border-gray-200 bg-white text-gray-900 hover:bg-gray-50'
                        }`}
                      style={{ minHeight: 40 }}
                    >
                      {Number.isInteger(amt) ? rupee(amt) : rupees2(amt)}
                    </button>
                  ))}
                </div>
                <input
                  id="cash-received"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  placeholder="Type the amount handed over"
                  aria-describedby="cash-change-result"
                  className="w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-base font-bold tabular-nums text-gray-900 placeholder:font-normal placeholder:text-gray-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  style={{ minHeight: 44 }}
                />
                {/* aria-live so the figure is announced as it changes, not just drawn. */}
                <div id="cash-change-result" aria-live="polite" className="mt-2 min-h-[28px]">
                  {change.state === 'change' && change.change > 0 && (
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm font-black text-gray-700">Return to customer</span>
                      <span className="text-2xl font-black text-green-600 tabular-nums">
                        {rupees2(change.change)}
                      </span>
                    </div>
                  )}
                  {change.state === 'change' && change.change === 0 && (
                    <div className="text-sm font-black text-green-700">Exact amount — no change due</div>
                  )}
                  {change.state === 'short' && (
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm font-black text-gray-700">Still to collect</span>
                      <span className="text-lg font-black text-red-600 tabular-nums">
                        {rupees2(change.shortBy)}
                      </span>
                    </div>
                  )}
                  {change.state === 'invalid' && (
                    <div className="text-xs font-bold text-red-600">Enter the amount in rupees, numbers only.</div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ── Split allocation rows ─────────────────────────────────── */}
          {payMode === 'split' && (
            <div className="px-4 pt-2 pb-1">
              {splitRows.map((row, idx) => (
                <SplitRow
                  key={idx}
                  row={row}
                  idx={idx}
                  grandTotal={payableTotal}
                  onChange={updateSplitRow}
                  onRemove={removeSplitRow}
                  canRemove={splitRows.length > 2}
                />
              ))}
              <div className="flex items-center justify-between mt-1.5">
                <button
                  onClick={addSplitRow}
                  className="flex items-center gap-1 text-xs text-blue-600 font-bold hover:text-blue-800 transition-colors"
                  style={{ minHeight: 32 }}
                >
                  <PlusIcon className="w-3.5 h-3.5" /> Add row
                </button>
                {splitBalanced ? (
                  <span
                    className="flex items-center gap-1 text-xs font-black text-green-700"
                    aria-label="Balanced"
                  >
                    <CheckCircleIcon className="w-3.5 h-3.5" />
                    Balanced · ₹0 left
                  </span>
                ) : (
                  <span className="text-xs font-bold tabular-nums text-red-600">
                    ₹{Math.abs(splitRemaining).toFixed(0)} {splitRemaining > 0 ? 'left' : 'over'}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* ── UPI QR ────────────────────────────────────────────────── */}
          {showUpiQr && upiAmount > 0 && (
            <div className="px-4 pt-2 pb-1 flex flex-col items-center">
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-3 inline-block">
                <QRCodeSVG
                  value={buildUpiUri(upiId, upiAmount)}
                  size={140}
                  level="M"
                  includeMargin={false}
                />
              </div>
              <div className="text-xs text-gray-500 mt-1.5 text-center">
                Scan to pay {rupee(upiAmount)} via UPI
              </div>
              <div className="text-xs text-gray-400 mt-0.5 font-mono break-all text-center px-2">
                {upiId}
              </div>
            </div>
          )}

          {/* ── Error ────────────────────────────────────────────────── */}
          {error && (
            <div className="mx-4 mt-2 mb-1 bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-xs font-bold text-red-700">
              {error}
            </div>
          )}

        </div>{/* end scrollable body */}

        {/* ── Sticky footer: print (no payment) · Settle + Settle & print · Settle & e-bill ── */}
        <div className="px-4 pt-2 pb-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-gray-100 bg-white flex flex-col gap-2">
          {/* Print the bill without collecting payment — for delivery/takeaway handoff. */}
          <button
            onClick={handlePrintBill}
            disabled={printing || !canSettle}
            aria-label="Print bill without settling"
            className="w-full flex items-center justify-center gap-2 bg-white border border-gray-300 text-gray-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl max-sm:rounded-2xl py-2.5 text-sm font-bold transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400/60"
            style={{ minHeight: 44 }}
          >
            <PrintIcon className="w-4 h-4" />
            {printing ? 'Printing…' : 'Print bill (no payment)'}
          </button>
          <div className="flex gap-2">
            <button
              onClick={() => handleSettle(false)}
              disabled={settling || !canSettle}
              aria-label="Settle without printing"
              className="flex-1 flex items-center justify-center bg-white border border-gray-300 text-gray-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl max-sm:rounded-2xl py-3.5 text-base font-bold transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400/60"
              style={{ minHeight: 52 }}
            >
              {settling ? 'Settling…' : 'Settle'}
            </button>
            <button
              onClick={() => handleSettle(true)}
              disabled={settling || !canSettle}
              aria-label={primaryLabel}
              className="flex-[1.6] flex items-center justify-center gap-2 bg-green-600 max-sm:bg-gradient-to-b max-sm:from-green-600 max-sm:to-green-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl max-sm:rounded-2xl py-3.5 text-base font-black transition-colors hover:bg-green-700 max-sm:shadow-[0_10px_24px_-10px_rgba(22,163,74,0.6)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/60"
              style={{ minHeight: 52 }}
            >
              <PrintIcon className="w-5 h-5" />
              {settling ? 'Settling…' : primaryLabel}
            </button>
          </div>
          {ebillEnabled && (
            <button
              onClick={() => handleSettle(false, true)}
              disabled={settling || !canSettle}
              aria-label="Settle and send e-bill on WhatsApp"
              className="w-full flex items-center justify-center gap-2 bg-white border border-emerald-600 text-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl max-sm:rounded-2xl py-3 text-base font-bold transition-colors hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
              style={{ minHeight: 48 }}
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="w-5 h-5" aria-hidden="true">
                <path d="M10 3.5a6 6 0 00-5.2 9l-.8 3 3.1-.8A6 6 0 1010 3.5z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {settling ? 'Settling…' : 'Settle & e-bill'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
