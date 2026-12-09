import { useEffect, useRef, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import axiosInstance from '../../../../../api/axiosInstance.js';
import { updateOrder, sendOrder, markSent, confirmOrder, cancelOrder, closeOrder } from '../../../../../api/purchasingV2.js';
import { toStockQty, toPacks } from './packMath.js';
import { fmt } from '../format.js';
import PoTimeline from './PoTimeline.jsx';
import ReceiveSheet from './ReceiveSheet.jsx';
import AddItemPicker from './AddItemPicker.jsx';

const STATUS_LABEL = {
  draft: 'Draft', sent: 'Sent', partial: 'Partially received', received: 'Received', cancelled: 'Cancelled',
};

// Long enough that a whole edited line is one save, short enough that leaving
// the field feels like it stuck (same budget RegisterRow uses for the same reason).
const SAVE_DEBOUNCE_MS = 600;

/**
 * Whether a line is edited in PACKS or in raw stock units.
 *
 * Almost every line divides evenly by its `packSize`, so packs is the normal
 * mode. A migrated draft can carry an `orderedQty` that is NOT a whole number
 * of packs (`toPacks` returns null for exactly that reason — see packMath.js).
 * Forcing packs mode on such a line would either blank the field or silently
 * multiply the wrong quantity by `packSize` on save (Minor a) — so a line
 * like that is edited in its own stock unit instead, same as one with no
 * `packSize` at all.
 */
function lineDisplayMode(l) {
  if (l.packSize && toPacks(l.orderedQty, l.packSize) != null) return 'packs';
  return 'stock';
}

/** A line's stable identity across a save. See the I1 fix note on `lineQty` below. */
function lineKey(l) {
  return l.ingredientId ?? l._id;
}

function seedLineQty(lines) {
  return Object.fromEntries((lines || []).map((l) => {
    const mode = lineDisplayMode(l);
    const value = mode === 'packs' ? String(toPacks(l.orderedQty, l.packSize)) : String(l.orderedQty);
    return [lineKey(l), value];
  }));
}

/**
 * One purchase order, opened either fresh off a draft or from the Orders list.
 *
 * R2 (controller ruling): Receive / ReceiveSheet is Task 12's job — this sheet
 * only gets as far as the vendor confirming a delivery date. The spot for
 * Receive is marked below so Task 12 has one place to add it.
 */
export default function PoSheet({ po, rid, onClose, onChanged }) {
  const [localPo, setLocalPo] = useState(po);
  const [lineQty, setLineQty] = useState(() => seedLineQty(po.lines));
  const [savingLines, setSavingLines] = useState(false);
  const [supplier, setSupplier] = useState(null);
  const [supplierLoaded, setSupplierLoaded] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendPrompt, setSendPrompt] = useState(null); // { via, text }
  const [clipboardText, setClipboardText] = useState(null);
  const [error, setError] = useState('');
  const [confirmDate, setConfirmDate] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [showReceive, setShowReceive] = useState(false);
  const [askClose, setAskClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const debounceRef = useRef(null);
  // Round 2, finding 2: the debounce timer and the save it triggers are two
  // separate windows of vulnerability. `flushPendingSave` used to check only
  // the timer, so once it fired (armed → null) but `updateOrder` was still in
  // flight, a flush looked like a no-op and Send/Cancel/close could race the
  // outstanding request. This ref holds THAT promise so a flush can await it.
  const inFlightSaveRef = useRef(null);
  // Round 3: `cancel()` awaits `flushPendingSave()` before doing anything
  // else, so `cancelling` (state, re-rendered async) isn't set until AFTER
  // that await — and while the debounce timer is still armed, `savingLines`
  // is also still false. A second click landing in that window re-entered
  // `cancel()` and fired a second `cancelOrder`. This ref is set true
  // synchronously, before the first `await`, so a same-tick second click is
  // rejected regardless of what has or hasn't re-rendered yet.
  const cancellingRef = useRef(false);

  // I1/I2: `updateOrder` rebuilds `lines` server-side on every save, so Mongoose
  // mints a fresh subdocument `_id` each time — these refs exist so a scheduled
  // or flushed save always reads the LATEST `localPo.lines` / `lineQty`, never a
  // stale closure from the render the debounce was armed on.
  const linesRef = useRef(localPo.lines || []);
  linesRef.current = localPo.lines || [];
  const lineQtyRef = useRef(lineQty);
  lineQtyRef.current = lineQty;
  // Final review I2: bumped on every keystroke. A save re-seeds the inputs
  // from its response only if no edit happened after it started — otherwise
  // a slow response would overwrite what the owner typed while it was out.
  const editGenRef = useRef(0);

  useEffect(() => { setLocalPo(po); }, [po]);

  // R1: "the supplier is loaded" is the whole rule. A PO with no supplierId
  // never fetches, so `supplierLoaded` stays false forever and "Send on
  // WhatsApp" keeps showing — that is deliberate, not a missing loading state.
  // SPEC 2: a fetch failure, or a supplierId the list simply doesn't contain,
  // is NOT "loaded with no phone" — it is not loaded at all, so it must not
  // hide the WhatsApp button either.
  useEffect(() => {
    let alive = true;
    if (!localPo.supplierId) {
      setSupplier(null);
      setSupplierLoaded(false);
      return undefined;
    }
    axiosInstance.get(`/restaurants/${rid}/inventory/suppliers`)
      .then(({ data }) => {
        if (!alive) return;
        const list = Array.isArray(data) ? data : (data?.suppliers || []);
        const found = list.find((s) => String(s._id) === String(localPo.supplierId)) || null;
        setSupplier(found);
        setSupplierLoaded(!!found);
      })
      .catch(() => { if (alive) { setSupplier(null); setSupplierLoaded(false); } });
    return () => { alive = false; };
  }, [rid, localPo.supplierId]);

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);

  /** Builds the save payload from the latest known lines + edited quantities, and saves. */
  async function doRunSave() {
    setSavingLines(true);
    setError('');
    const startGen = editGenRef.current;
    try {
      const qtyMap = lineQtyRef.current;
      const lines = linesRef.current.map((l) => {
        const mode = lineDisplayMode(l);
        const value = qtyMap[lineKey(l)];
        return {
          ingredientId: l.ingredientId,
          orderedQty: mode === 'packs' ? toStockQty(value, l.packSize) : (Number(value) || 0),
          unitCost: l.unitCost,
          suggestedQty: l.suggestedQty ?? null,
        };
      });
      const sentIds = new Set(lines.map((l) => String(l.ingredientId)));
      const { data } = await updateOrder(rid, localPo._id, { lines });
      // A line added (addLine) while this save was in flight is in neither the
      // payload nor the response — keep it, or the response would erase it and
      // the queued follow-up save would never send it.
      const savedLines = data.lines || [];
      const extra = linesRef.current.filter((l) => !sentIds.has(String(l.ingredientId))
        && !savedLines.some((d) => String(d.ingredientId) === String(l.ingredientId)));
      const merged = [...savedLines, ...extra];
      setLocalPo({ ...data, lines: merged });
      // Set now, not on the next render: a save chained right behind this one
      // builds its payload before React has re-rendered.
      linesRef.current = merged;
      // I1: re-seed from the SAVED lines, keyed by ingredientId — the server just
      // minted new `_id`s, but ingredientId (unique per PO) survives, so the
      // inputs keep showing what was just saved instead of going blank.
      // Final review I2: only if nothing was typed since this save started.
      // If something was, the inputs already hold the newer values and a
      // debounced save for them is armed or queued behind this one.
      if (editGenRef.current === startGen) {
        const seeded = seedLineQty(merged);
        lineQtyRef.current = seeded;
        setLineQty(seeded);
      }
      return true;
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save that change');
      return false;
    } finally {
      setSavingLines(false);
    }
  }

  /**
   * Runs a save and tracks it in `inFlightSaveRef` for the duration, so a flush can await it.
   * Final review I2: saves are serialized. Each one is chained onto the tail of
   * the previous, so only one updateOrder is ever out at a time, each builds
   * its payload from the latest values when it actually starts, and
   * `inFlightSaveRef` is always the tail — a flush that awaits it waits for
   * every save queued so far.
   */
  function runSave() {
    const prev = inFlightSaveRef.current || Promise.resolve(true);
    const promise = prev.then(() => doRunSave());
    inFlightSaveRef.current = promise;
    promise.finally(() => {
      if (inFlightSaveRef.current === promise) inFlightSaveRef.current = null;
    });
    return promise;
  }

  function scheduleSave() {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      runSave();
    }, SAVE_DEBOUNCE_MS);
  }

  /**
   * I2 / round 2 finding 2: run (and await) whatever save is still pending,
   * before sending, cancelling or closing. Two separate windows: the timer
   * may still be armed (nothing has hit the network yet — clear it and save
   * now), or the timer already fired and `updateOrder` is in flight (nothing
   * new to start — just wait for the one already running).
   */
  async function flushPendingSave() {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
      return runSave();
    }
    if (inFlightSaveRef.current) return inFlightSaveRef.current;
    return true;
  }

  // I2: the updater passed to setState must stay pure — scheduling a save is a
  // side effect, so it happens here, once, after the state update is queued.
  function onQtyChange(key, value) {
    editGenRef.current += 1;
    setLineQty((prev) => ({ ...prev, [key]: value }));
    scheduleSave();
  }

  // #3: a new line goes through the same debounced save path as a quantity
  // edit, so it cannot race a save already in flight (see doRunSave).
  function addLine(item) {
    const line = {
      ingredientId: item.ingredientId, name: item.name, unit: item.unit,
      packSize: item.packSize || null, purchaseUnit: item.purchaseUnit || null,
      orderedQty: item.packSize || 1, unitCost: item.unitCost, suggestedQty: null,
    };
    linesRef.current = [...linesRef.current, line];
    setLocalPo((p) => ({ ...p, lines: [...(p.lines || []), line] }));
    editGenRef.current += 1;
    const key = lineKey(line);
    const value = String(lineDisplayMode(line) === 'packs' ? 1 : line.orderedQty);
    lineQtyRef.current = { ...lineQtyRef.current, [key]: value };
    setLineQty((prev) => ({ ...prev, [key]: value }));
    scheduleSave();
  }

  async function copyText(text) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setClipboardText(null);
    } catch {
      setClipboardText(text);
    }
  }

  /**
   * SPEC 1: 'manual' never opens a link, even though the server may still hand back a waLink.
   * Final review I7: this runs after an await, and iOS Safari blocks a
   * window.open that is not in the tap's own call stack — on the default
   * send path (D2). The attempt stays, but "Did it go?" always carries the
   * link as a real anchor the owner can tap.
   */
  async function offerFallback(via, text, waLinkUrl, mailtoUrl) {
    const link = via === 'email' ? mailtoUrl : via === 'whatsapp' ? waLinkUrl : null;
    if (link) {
      window.open(link, '_blank', 'noopener');
    } else {
      await copyText(text);
    }
    setSendPrompt({ via, text, link });
  }

  async function doSend(via) {
    // I2: never send stale quantities — flush first, and never send at all if that fails.
    const flushed = await flushPendingSave();
    if (!flushed) return;
    setSending(true);
    setError('');
    try {
      const { data } = await sendOrder(rid, localPo._id, via);
      if (data.delivered) {
        // Functional: `localPo` in this closure predates the flush above, and
        // a flushed save bumped receiveSeq (I1) — a stale copy would make the
        // next receive 409.
        setLocalPo((prev) => data.po || { ...prev, status: 'sent', sentVia: via });
        setSendPrompt(null);
        onChanged?.();
        return;
      }
      await offerFallback(via, data.text, data.waLink, data.mailto);
    } catch (err) {
      const resp = err?.response?.data;
      setError(resp?.error || 'Could not send this order');
      // Minor (b): a failed template send (502) still hands back text/links —
      // the order stays a draft, but the owner can still share it by hand.
      if (err?.response?.status === 502 && resp?.text) {
        await offerFallback(via, resp.text, resp.waLink, resp.mailto);
      }
    } finally {
      setSending(false);
    }
  }

  async function confirmSent() {
    if (!sendPrompt) return;
    setSending(true);
    setError('');
    try {
      const { data } = await markSent(rid, localPo._id, sendPrompt.via);
      setLocalPo(data);
      setSendPrompt(null);
      setClipboardText(null);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not mark this sent');
    } finally {
      setSending(false);
    }
  }

  async function saveConfirmedDate() {
    if (!confirmDate) return;
    setConfirming(true);
    setError('');
    try {
      const { data } = await confirmOrder(rid, localPo._id, confirmDate);
      setLocalPo(data);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save that date');
    } finally {
      setConfirming(false);
    }
  }

  async function cancel() {
    // Round 3: reject re-entry synchronously, before the flush (or anything
    // else) gets a chance to await. `setCancelling(true)` also happens here,
    // synchronously, so the button disables on the very next render — the
    // ref is what makes that safe even a tick before that render lands.
    if (cancellingRef.current) return;
    cancellingRef.current = true;
    setCancelling(true);
    setError('');
    try {
      // Round 2, finding 1: an edit made just before Cancel must reach the
      // server (or fail loudly) rather than being abandoned mid-flight.
      const flushed = await flushPendingSave();
      if (!flushed) return;
      await cancelOrder(rid, localPo._id);
      onChanged?.();
      onClose?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not cancel this order');
    } finally {
      setCancelling(false);
      cancellingRef.current = false;
    }
  }

  // I4: a partial order whose rest is never coming. Asked first — it cannot be undone.
  async function closeAsReceived() {
    if (closing) return;
    setClosing(true);
    setError('');
    try {
      const { data } = await closeOrder(rid, localPo._id);
      setLocalPo(data);
      setAskClose(false);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not close this order');
    } finally {
      setClosing(false);
    }
  }

  // I2: closing (backdrop click / Esc, via SheetShell) must not silently drop
  // an edit that hasn't reached the server yet.
  async function handleClose() {
    const flushed = await flushPendingSave();
    if (!flushed) return;
    onClose?.();
  }

  // Round-1 fix (I1): flush before switching into Receive, same as every
  // other exit from this sheet (Send, Cancel, close) — a receive must never
  // read a quantity edit that hasn't reached the server yet.
  async function openReceive() {
    const flushed = await flushPendingSave();
    if (!flushed) return;
    setShowReceive(true);
  }

  // R1: shown UNLESS the supplier is loaded AND has no phone.
  const showWhatsApp = !(supplierLoaded && !supplier?.phone);
  const showEmail = !!supplier?.email;
  const isDraft = localPo.status === 'draft';
  const isSentLike = localPo.status === 'sent' || localPo.status === 'partial';
  const sendDisabled = sending || savingLines;

  // Round-1 fix (I1): REPLACE this sheet with ReceiveSheet, the same
  // one-sheet-at-a-time pattern StockRowSheet uses for its own sub-sheets.
  // Two independently-mounted <SheetShell>s each bind their own Escape
  // listener with no dedup, so a nested ReceiveSheet used to close both
  // sheets (and double the backdrop) on a single Escape press. Returning
  // ReceiveSheet in place of this sheet's own SheetShell means only one
  // SheetShell — and one Escape listener — is ever mounted at a time.
  if (showReceive) {
    return (
      <ReceiveSheet
        rid={rid}
        po={localPo}
        onClose={() => setShowReceive(false)}
        onDone={(updatedPo) => {
          setLocalPo(updatedPo);
          onChanged?.();
          setShowReceive(false);
        }}
      />
    );
  }

  return (
    <SheetShell title={localPo.poNumber} subtitle={STATUS_LABEL[localPo.status] || localPo.status} onClose={handleClose}>
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <ul className="space-y-2">
        {(localPo.lines || []).map((l) => {
          const key = lineKey(l);
          const mode = lineDisplayMode(l);
          return (
            <li key={key} className="rounded-lg border border-slate-200 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-medium text-slate-900">{l.name}</span>
                {isDraft ? (
                  <label className="flex items-center gap-1">
                    <span className="sr-only">Quantity for {l.name}</span>
                    <input
                      type="number" inputMode="decimal" step="any"
                      value={lineQty[key] ?? ''}
                      onChange={(e) => onQtyChange(key, e.target.value)}
                      className="min-h-[44px] w-20 rounded-lg border border-slate-200 px-2 text-right text-sm"
                    />
                    <span className="text-xs text-slate-500">{mode === 'packs' ? (l.purchaseUnit || 'pack') : l.unit}</span>
                  </label>
                ) : (
                  <span className="text-xs text-slate-600">{fmt(l.orderedQty)} {l.unit}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {isDraft && (
        <AddItemPicker rid={rid} supplierId={localPo.supplierId || null}
          excludeIds={(localPo.lines || []).map((l) => String(l.ingredientId))} onPick={addLine} />
      )}
      {savingLines && <p className="mt-1 text-xs text-slate-400">Saving…</p>}

      {isDraft && (
        <div className="mt-4 flex flex-wrap gap-2">
          {showWhatsApp && (
            <button type="button" disabled={sendDisabled} onClick={() => doSend('whatsapp')}
                    className="min-h-[44px] flex-1 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white disabled:opacity-40">
              Send on WhatsApp
            </button>
          )}
          {showEmail && (
            <button type="button" disabled={sendDisabled} onClick={() => doSend('email')}
                    className="min-h-[44px] flex-1 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 disabled:opacity-40">
              Send by email
            </button>
          )}
          <button type="button" disabled={sendDisabled} onClick={() => doSend('manual')}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 disabled:opacity-40">
            Copy order
          </button>
        </div>
      )}

      {sendPrompt && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm font-medium text-amber-900">Did it go?</p>
          {sendPrompt.link && (
            <a href={sendPrompt.link} target="_blank" rel="noopener noreferrer"
               className="mt-2 flex min-h-[44px] w-full items-center justify-center rounded-lg border border-amber-300 bg-white text-sm font-medium text-amber-900 underline">
              {sendPrompt.via === 'email' ? 'Open email' : 'Open WhatsApp'}
            </a>
          )}
          {clipboardText && (
            <textarea
              readOnly
              value={clipboardText}
              className="mt-2 w-full rounded-lg border border-amber-200 bg-white p-2 text-xs text-slate-700"
              rows={4}
            />
          )}
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => { setSendPrompt(null); setClipboardText(null); }}
                    className="min-h-[44px] flex-1 rounded-lg border border-amber-300 bg-white text-sm font-medium text-amber-900">
              Not yet
            </button>
            <button type="button" onClick={confirmSent} disabled={sending}
                    className="min-h-[44px] flex-1 rounded-lg bg-amber-600 text-sm font-medium text-white disabled:opacity-40">
              Yes, it went
            </button>
          </div>
        </div>
      )}

      {!isDraft && <PoTimeline rid={rid} poId={localPo._id} />}

      {isSentLike && (
        <div className="mt-4 rounded-lg border border-slate-200 p-3">
          <label className="block text-xs font-medium text-slate-600" htmlFor="po-confirm-date">
            Vendor confirmed → pick date
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="po-confirm-date" type="date" value={confirmDate}
              onChange={(e) => setConfirmDate(e.target.value)}
              className="min-h-[44px] flex-1 rounded-lg border border-slate-200 px-2 text-sm"
            />
            <button type="button" onClick={saveConfirmedDate} disabled={confirming || !confirmDate}
                    className="min-h-[44px] rounded-lg bg-slate-900 px-3 text-sm font-medium text-white disabled:opacity-40">
              Save
            </button>
          </div>
          <button type="button" onClick={openReceive}
                  className="mt-3 min-h-[44px] w-full rounded-lg bg-emerald-600 text-sm font-medium text-white">
            Receive delivery
          </button>
          {localPo.status === 'partial' && !askClose && (
            <button type="button" onClick={() => setAskClose(true)}
                    className="mt-2 min-h-[44px] w-full rounded-lg border border-slate-200 text-sm font-medium text-slate-700">
              Close — nothing more coming
            </button>
          )}
          {localPo.status === 'partial' && askClose && (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm text-amber-900">
                Close this order as it is? What arrived stays in stock. Nothing more can be received on it.
              </p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => setAskClose(false)}
                        className="min-h-[44px] flex-1 rounded-lg border border-amber-300 bg-white text-sm font-medium text-amber-900">
                  Keep it open
                </button>
                <button type="button" onClick={closeAsReceived} disabled={closing}
                        className="min-h-[44px] flex-1 rounded-lg bg-amber-600 text-sm font-medium text-white disabled:opacity-40">
                  {closing ? 'Closing…' : 'Yes, close it'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {(isDraft || localPo.status === 'sent') && (
        <button type="button" onClick={cancel} disabled={cancelling}
                className="mt-4 min-h-[44px] w-full rounded-lg border border-red-200 text-sm font-medium text-red-700 disabled:opacity-40">
          Cancel order
        </button>
      )}
    </SheetShell>
  );
}
