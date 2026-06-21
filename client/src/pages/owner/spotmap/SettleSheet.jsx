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
//
// Props:
//   restaurantId  string
//   table         { tableId, tableNumber }
//   bill          billPayload from GET /restaurants/:rid/tables/:tableId/bill
//   discounts     [{ name, type, value, maxAmount? }]  — presets
//   charges       [{ name, type, value, enabled? }]    — misc charge presets (display-only)
//   upiId         string | null
//   onSettled     () => void
//   onClose       () => void

import { useState, useMemo, useCallback } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import axios from '../../../api/axiosInstance.js';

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

// ─── Helpers ─────────────────────────────────────────────────────────────────

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;
const TOL = 0.05;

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

// ─── Main Component ───────────────────────────────────────────────────────────

export default function SettleSheet({
  restaurantId,
  table,
  bill: initialBill,
  discounts = [],
  charges = [],
  upiId,
  onSettled,
  onClose,
}) {
  // Live bill — refreshed after discount/charge apply
  const [bill, setBill] = useState(initialBill);
  const [picker, setPicker] = useState(null); // 'discount' | 'charge' | null
  const [payMode, setPayMode] = useState('cash'); // 'cash' | 'upi' | 'card' | 'split'
  const [splitRows, setSplitRows] = useState([
    { method: 'cash', amount: '' },
    { method: 'upi', amount: '' },
  ]);
  const [settling, setSettling] = useState(false);
  const [error, setError] = useState('');
  const [applyingDiscount, setApplyingDiscount] = useState(false);

  const grandTotal = bill?.grandTotal ?? 0;
  const breakdown = bill?.billBreakdown ?? {};

  // ── Refetch bill ────────────────────────────────────────────────────────────
  const refetchBill = useCallback(async () => {
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/tables/${table.tableId}/bill`);
      setBill(data);
    } catch {
      // Ignore — user sees stale total until next action
    }
  }, [restaurantId, table.tableId]);

  // ── Apply discount ──────────────────────────────────────────────────────────
  async function applyDiscount(preset) {
    setApplyingDiscount(true);
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/tables/${table.tableId}/discount`, {
        name: preset.name,
        type: preset.type,
        value: preset.value,
        ...(preset.maxAmount != null ? { maxAmount: preset.maxAmount } : {}),
      });
      // POST returns { ok, manualDiscount } — always refetch for live breakdown
      await refetchBill();
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to apply discount');
    } finally {
      setApplyingDiscount(false);
      setPicker(null);
    }
  }

  // ── Split helpers ───────────────────────────────────────────────────────────
  const splitSum = useMemo(
    () => splitRows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0),
    [splitRows]
  );
  const splitRemaining = grandTotal - splitSum;
  const splitBalanced = Math.abs(splitRemaining) < TOL;

  function updateSplitRow(idx, field, val) {
    setSplitRows((rows) => rows.map((r, i) => (i === idx ? { ...r, [field]: field === 'amount' ? val : val } : r)));
  }
  function addSplitRow() {
    setSplitRows((rows) => [...rows, { method: 'cash', amount: '' }]);
  }
  function removeSplitRow(idx) {
    setSplitRows((rows) => rows.filter((_, i) => i !== idx));
  }

  // ── Settle & print ──────────────────────────────────────────────────────────
  const canSettle = payMode !== 'split' || splitBalanced;

  async function handleSettle() {
    if (!canSettle || settling) return;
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
      await axios.post(`/restaurants/${restaurantId}/tables/${table.tableId}/bill-done`, body);
      onSettled?.();
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to settle bill');
    } finally {
      setSettling(false);
    }
  }

  // ── UPI QR visibility ───────────────────────────────────────────────────────
  const showUpiQr =
    upiId &&
    (payMode === 'upi' ||
      (payMode === 'split' && splitRows.some((r) => r.method === 'upi')));

  const upiAmount =
    payMode === 'upi'
      ? grandTotal
      : splitRows.filter((r) => r.method === 'upi').reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        style={{ maxHeight: '92dvh' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settle-sheet-title"
      >
        {/* ── Header ─────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
          <div>
            <div id="settle-sheet-title" className="text-base font-black text-gray-900">
              Settle — Spot {table.tableNumber}
            </div>
            {(bill?.customerName || bill?.customerPhone) && (
              <div className="text-xs text-gray-500 mt-0.5">
                {[bill.customerName, bill.customerPhone].filter(Boolean).join(' · ')}
              </div>
            )}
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

          {/* ── Apply Discount / Misc charge chips ──────────────────── */}
          <div className="relative px-4 pt-3 pb-1">
            <div className="flex gap-2">
              {/* Discount chip */}
              <button
                onClick={() => setPicker(picker === 'discount' ? null : 'discount')}
                disabled={applyingDiscount}
                aria-label="Discount"
                className="flex items-center gap-1.5 bg-green-50 border border-green-200 text-green-700 rounded-lg px-3 py-1.5 text-xs font-black disabled:opacity-50 transition-colors hover:bg-green-100"
                style={{ minHeight: 36 }}
              >
                <PlusIcon className="w-3 h-3" />
                Discount
              </button>
              {/* Misc charge chip — display only; see report for endpoint status */}
              <button
                onClick={() => setPicker(picker === 'charge' ? null : 'charge')}
                aria-label="Misc charge"
                className="flex items-center gap-1.5 bg-blue-50 border border-blue-200 text-blue-700 rounded-lg px-3 py-1.5 text-xs font-black transition-colors hover:bg-blue-100"
                style={{ minHeight: 36 }}
              >
                <PlusIcon className="w-3 h-3" />
                Misc charge
              </button>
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
              </PickerPanel>
            )}

            {/* Misc charge picker — informs user no server endpoint yet */}
            {picker === 'charge' && (
              <PickerPanel title="Misc charge" onClose={() => setPicker(null)}>
                {charges.length === 0 && (
                  <p className="text-xs text-gray-500 px-2 py-1">No charge presets configured.</p>
                )}
                {charges.map((c, i) => (
                  <PresetRow
                    key={i}
                    label={c.name}
                    meta={c.type === 'percent' ? `${c.value}%` : rupee(c.value)}
                    onClick={() => {
                      // No session-level charge endpoint exists yet (charges are punched
                      // at order-time via ItemGridCart). Show informational note.
                      setError('Misc charges must be added when placing the order. No session-charge endpoint yet.');
                      setPicker(null);
                    }}
                  />
                ))}
                <p className="text-xs text-gray-400 px-1 mt-1">
                  Charges are added at order time. A session-charge endpoint is needed to apply here.
                </p>
              </PickerPanel>
            )}
          </div>

          {/* ── Bill lines ──────────────────────────────────────────── */}
          <div className="px-4 pt-2 pb-1">
            {/* Items */}
            {(bill?.orders ?? []).flatMap((o) => o.items ?? []).map((item, i) => (
              <div key={i} className="flex justify-between py-1 border-b border-gray-50">
                <span className="text-sm text-gray-700">
                  {item.quantity} × {item.name}
                </span>
                <span className="text-sm text-gray-700 tabular-nums">
                  {rupee(item.quantity * item.price)}
                </span>
              </div>
            ))}

            {/* Subtotal */}
            <div className="flex justify-between py-1.5 mt-1">
              <span className="text-xs text-gray-500">Subtotal</span>
              <span className="text-xs text-gray-500 tabular-nums">{rupee(breakdown.rawSubtotal)}</span>
            </div>

            {/* Offer discount */}
            {breakdown.offerDiscountTotal > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-green-700">Offer discount</span>
                <span className="text-xs text-green-700 tabular-nums">−{rupee(breakdown.offerDiscountTotal)}</span>
              </div>
            )}

            {/* Manual discount */}
            {breakdown.manualDiscountAmount > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-green-700">
                  Discount{bill?.manualDiscount?.presetName ? ` (${bill.manualDiscount.presetName})` : ''}
                </span>
                <span className="text-xs text-green-700 tabular-nums">−{rupee(breakdown.manualDiscountAmount)}</span>
              </div>
            )}

            {/* Charges */}
            {(breakdown.charges ?? []).map((c, i) => (
              <div key={i} className="flex justify-between py-0.5">
                <span className="text-xs text-gray-600">{c.name}</span>
                <span className="text-xs text-gray-600 tabular-nums">+{rupee(c.amount)}</span>
              </div>
            ))}

            {/* GST */}
            {breakdown.totalTax > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-gray-500">
                  GST ({breakdown.cgstPercent}% CGST + {breakdown.sgstPercent}% SGST)
                </span>
                <span className="text-xs text-gray-500 tabular-nums">{rupee(breakdown.totalTax)}</span>
              </div>
            )}

            {/* Round-off */}
            {breakdown.roundOff !== 0 && breakdown.roundOff != null && (
              <div className="flex justify-between py-0.5">
                <span className="text-xs text-gray-400">Round-off</span>
                <span className="text-xs text-gray-400 tabular-nums">
                  {breakdown.roundOff > 0 ? '+' : ''}{breakdown.roundOff}
                </span>
              </div>
            )}

            {/* Total */}
            <div className="flex justify-between items-baseline pt-2 border-t-2 border-dashed border-gray-200 mt-1">
              <span className="text-base font-black text-gray-900">Total</span>
              <span className="text-xl font-black text-gray-900 tabular-nums">{rupee(grandTotal)}</span>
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
                  className={`flex-1 rounded-xl py-2 text-sm font-black transition-colors border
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

          {/* ── Split allocation rows ─────────────────────────────────── */}
          {payMode === 'split' && (
            <div className="px-4 pt-2 pb-1">
              {splitRows.map((row, idx) => (
                <SplitRow
                  key={idx}
                  row={row}
                  idx={idx}
                  grandTotal={grandTotal}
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
                  <span className="text-xs font-bold text-red-600">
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

        {/* ── Sticky footer: Settle & print bill ──────────────────────── */}
        <div className="px-4 pt-2 pb-4 border-t border-gray-100 bg-white">
          <button
            onClick={handleSettle}
            disabled={settling || !canSettle}
            aria-label="Settle & print bill"
            className="w-full flex items-center justify-center gap-2 bg-green-600 disabled:opacity-50 text-white rounded-xl py-3.5 text-base font-black transition-colors hover:bg-green-700"
            style={{ minHeight: 52 }}
          >
            <PrintIcon className="w-5 h-5" />
            {settling ? 'Settling…' : 'Settle & print bill'}
          </button>
        </div>
      </div>
    </div>
  );
}
