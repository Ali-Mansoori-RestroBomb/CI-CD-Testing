import { useRef, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import { receiveOrder, getOrder } from '../../../../../api/purchasingV2.js';
import { toStockQty, toPacks, perUnitCost, perPackCost } from './packMath.js';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import { fmt } from '../format.js';

const STALE_MESSAGE = 'This order changed on another screen.';

/** How much of a line is still owed — the same figure R5 and D6 both key off. */
function outstandingOf(l) {
  return Math.max(0, (Number(l.orderedQty) || 0) - (Number(l.receivedQty) || 0));
}

/**
 * Whether a line is entered in PACKS. Requires a `packSize` AND a
 * `purchaseUnit` to name the pack in the UI, and — same fallback Task 11
 * uses in PoSheet's `lineDisplayMode` — the outstanding amount must itself
 * be a whole number of packs. A migrated line whose outstanding doesn't
 * divide evenly falls back to stock-unit entry, same as PoSheet's own
 * non-integer-pack case.
 */
function packModeOf(l, outstanding) {
  return !!(l.packSize && l.purchaseUnit && toPacks(outstanding, l.packSize) != null);
}

function seedLineState(lines) {
  return Object.fromEntries((lines || []).map((l) => {
    const outstanding = outstandingOf(l);
    const packMode = packModeOf(l, outstanding);
    const displayAmount = packMode ? toPacks(outstanding, l.packSize) : outstanding;
    const displayPrice = packMode ? perPackCost(l.unitCost, l.packSize) : l.unitCost;
    const price = String(displayPrice ?? '');
    // `seedPrice` is what the field started as. Only a price the owner
    // actually changed is sent (C1): the seeded pack price is rounded for
    // display, and converting it back would write a slightly different cost.
    return [l._id, { mode: 'all', amount: String(displayAmount ?? 0), price, seedPrice: price }];
  }));
}

/**
 * The per-stock-unit price to send for a line, or null to send none. A price
 * is sent only when the owner edited the field to something other than its
 * seeded value, and it is a real, positive number. A blank or untouched field
 * sends nothing, and the server keeps the line's price and the ingredient's
 * cost as they are (I3).
 */
function editedUnitCost(st, packMode, packSize) {
  if (st.price === st.seedPrice) return null;
  if (String(st.price).trim() === '') return null;
  const n = Number(st.price);
  if (!Number.isFinite(n) || n <= 0) return null;
  return packMode ? perUnitCost(n, packSize) : n;
}

/**
 * Receive a delivery against one purchase order (Task 12).
 *
 * Every line defaults to "All arrived" against what's still outstanding —
 * one tap for the common case of a delivery that showed up complete. "Short"
 * records what actually arrived; "Damaged" records what's unusable and backs
 * the rest into `arrived` (R5). A line already fully received is read-only
 * and never sent — the server itself skips a 0/0 line, but it also 400s on
 * an EMPTY receipt, so a delivery of "nothing new" from an all-received PO
 * would 400 rather than silently succeed; that PO simply has no lines left
 * to show here.
 *
 * `receiveSeq` is the optimistic-concurrency claim (D6): a 409 means the
 * order moved under this sheet (another receipt, another edit) and this
 * sheet must not guess at a merge — it shows the fixed message and offers
 * Reload, which re-reads the order and reseeds the form from it. No retry
 * without an explicit Reload (controller ruling).
 */
export default function ReceiveSheet({ rid, po, onDone, onClose }) {
  const [localPo, setLocalPo] = useState(po);
  const [lineState, setLineState] = useState(() => seedLineState(po.lines));
  const [paidCash, setPaidCash] = useState(false);
  const restaurant = useRestaurant();
  const billsOn = restaurant?.flags?.supplierBillsV2 === true;
  const [billNo, setBillNo] = useState('');
  const [billDate, setBillDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState('');
  // Review Focus #1: a slow network plus a second tap must not submit twice.
  // `submitting` (state) only disables the button after a re-render; this
  // ref is set synchronously, before any await, so a second click landing in
  // the same tick is rejected regardless of what has re-rendered yet.
  const submittingRef = useRef(false);

  function patchLine(id, patch) {
    setLineState((s) => ({ ...s, [id]: { ...s[id], ...patch } }));
  }

  async function submit() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      const lines = [];
      for (const l of localPo.lines || []) {
        const outstanding = outstandingOf(l);
        if (outstanding <= 0) continue; // read-only line — nothing left to receive
        const packMode = packModeOf(l, outstanding);
        const st = lineState[l._id] || { mode: 'all', amount: '', price: '', seedPrice: '' };
        const entered = packMode ? toStockQty(st.amount, l.packSize) : (Number(st.amount) || 0);

        let arrived;
        let damaged;
        if (st.mode === 'damaged') {
          damaged = entered;
          arrived = Math.max(0, outstanding - damaged);
        } else if (st.mode === 'short') {
          arrived = entered;
          damaged = 0;
        } else {
          arrived = outstanding;
          damaged = 0;
        }

        const unitCost = editedUnitCost(st, packMode, l.packSize);
        lines.push(unitCost === null ? { lineId: l._id, arrived, damaged } : { lineId: l._id, arrived, damaged, unitCost });
      }

      const body = { receiveSeq: localPo.receiveSeq, lines };
      if (billsOn && (billNo.trim() || billDate)) body.bill = { invoiceNumber: billNo.trim(), invoiceDate: billDate || null };
      if (paidCash) body.paymentMode = 'cash';

      const { data } = await receiveOrder(rid, localPo._id, body);
      onDone?.(data);
    } catch (err) {
      if (err?.response?.status === 409) {
        setStale(true);
      } else {
        setError(err?.response?.data?.error || 'Could not receive this delivery');
      }
    } finally {
      setSubmitting(false);
      submittingRef.current = false;
    }
  }

  async function reload() {
    setReloading(true);
    setError('');
    try {
      const { data } = await getOrder(rid, localPo._id);
      setLocalPo(data);
      setLineState(seedLineState(data.lines));
      setStale(false);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not reload this order');
    } finally {
      setReloading(false);
    }
  }

  return (
    <SheetShell title={`Receive ${localPo.poNumber}`} onClose={onClose}>
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {stale && (
        <div role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm text-amber-900">{STALE_MESSAGE}</p>
          <button type="button" onClick={reload} disabled={reloading}
                  className="mt-2 min-h-[44px] w-full rounded-lg bg-amber-600 text-sm font-medium text-white disabled:opacity-40">
            {reloading ? 'Reloading…' : 'Reload'}
          </button>
        </div>
      )}

      <ul className="space-y-3">
        {(localPo.lines || []).map((l) => {
          const outstanding = outstandingOf(l);

          if (outstanding <= 0) {
            return (
              <li key={l._id} className="rounded-lg border border-slate-200 p-2 text-sm text-slate-500">
                {l.name} — fully received
              </li>
            );
          }

          const packMode = packModeOf(l, outstanding);
          const unitLabel = packMode ? l.purchaseUnit : l.unit;
          const st = lineState[l._id] || { mode: 'all', amount: '', price: '', seedPrice: '' };

          return (
            <li key={l._id} className="rounded-lg border border-slate-200 p-2">
              <p className="text-sm font-medium text-slate-900">{l.name}</p>
              <p className="text-xs text-slate-500">
                {packMode ? fmt(toPacks(outstanding, l.packSize)) : fmt(outstanding)} {unitLabel} outstanding
              </p>

              <div className="mt-2 flex gap-1" role="group" aria-label={`Receive status for ${l.name}`}>
                {['all', 'short', 'damaged'].map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => patchLine(l._id, { mode })}
                    className={`min-h-[36px] flex-1 rounded-lg border px-2 text-xs font-medium capitalize ${
                      st.mode === mode ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-700'}`}
                  >
                    {mode === 'all' ? 'All arrived' : mode}
                  </button>
                ))}
              </div>

              {(st.mode === 'short' || st.mode === 'damaged') && (
                <label className="mt-2 flex items-center gap-2">
                  <span className="text-xs text-slate-600">
                    {unitLabel}s {st.mode === 'short' ? 'arrived' : 'damaged'}
                  </span>
                  <input
                    type="number" inputMode="decimal" step="any"
                    aria-label={`${unitLabel}s ${st.mode === 'short' ? 'arrived' : 'damaged'}`}
                    value={st.amount}
                    onChange={(e) => patchLine(l._id, { amount: e.target.value })}
                    className="min-h-[44px] w-20 rounded-lg border border-slate-200 px-2 text-right text-sm"
                  />
                </label>
              )}

              <label className="mt-2 flex items-center gap-2">
                <span className="text-xs text-slate-600">Price per {unitLabel}</span>
                <input
                  type="number" inputMode="decimal" step="any"
                  aria-label={`Price per ${unitLabel}`}
                  value={st.price}
                  onChange={(e) => patchLine(l._id, { price: e.target.value })}
                  className="min-h-[44px] w-24 rounded-lg border border-slate-200 px-2 text-right text-sm"
                />
              </label>
            </li>
          );
        })}
      </ul>

      {billsOn && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="text-xs">Bill number (optional)
            <input aria-label="Bill number (optional)" value={billNo} onChange={(e) => setBillNo(e.target.value)} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
          </label>
          <label className="text-xs">Bill date
            <input aria-label="Bill date" type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
          </label>
          <p className="col-span-2 text-xs text-slate-500">Creates a draft bill for this delivery. Open it from the timeline to add GST and a photo.</p>
        </div>
      )}

      <label className="mt-4 flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={paidCash} onChange={(e) => setPaidCash(e.target.checked)} className="h-4 w-4" />
        Paid in cash now
      </label>

      <button type="button" onClick={submit} disabled={submitting || stale}
              className="mt-4 min-h-[44px] w-full rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40">
        {submitting ? 'Receiving…' : 'Receive'}
      </button>
    </SheetShell>
  );
}
