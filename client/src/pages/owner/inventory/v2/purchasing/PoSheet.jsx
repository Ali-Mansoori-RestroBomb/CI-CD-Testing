import { useEffect, useRef, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import axiosInstance from '../../../../../api/axiosInstance.js';
import { updateOrder, sendOrder, markSent, confirmOrder, cancelOrder } from '../../../../../api/purchasingV2.js';
import { toStockQty, toPacks } from './packMath.js';
import { fmt } from '../format.js';

const STATUS_LABEL = {
  draft: 'Draft', sent: 'Sent', partial: 'Partially received', received: 'Received', cancelled: 'Cancelled',
};

// Long enough that a whole edited line is one save, short enough that leaving
// the field feels like it stuck (same budget RegisterRow uses for the same reason).
const SAVE_DEBOUNCE_MS = 600;

/**
 * One purchase order, opened either fresh off a draft or from the Orders list.
 *
 * R2 (controller ruling): Receive / ReceiveSheet is Task 12's job — this sheet
 * only gets as far as the vendor confirming a delivery date. The spot for
 * Receive is marked below so Task 12 has one place to add it.
 */
export default function PoSheet({ po, rid, onClose, onChanged }) {
  const [localPo, setLocalPo] = useState(po);
  const [lineQty, setLineQty] = useState(() => Object.fromEntries(
    (po.lines || []).map((l) => [l._id, String(l.packSize ? (toPacks(l.orderedQty, l.packSize) ?? '') : l.orderedQty)]),
  ));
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
  const debounceRef = useRef(null);
  const linesRef = useRef(localPo.lines || []);
  linesRef.current = localPo.lines || [];

  useEffect(() => { setLocalPo(po); }, [po]);

  // R1: "the supplier is loaded" is the whole rule. A PO with no supplierId
  // never fetches, so `supplierLoaded` stays false forever and "Send on
  // WhatsApp" keeps showing — that is deliberate, not a missing loading state.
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
        setSupplier(list.find((s) => String(s._id) === String(localPo.supplierId)) || null);
        setSupplierLoaded(true);
      })
      .catch(() => { if (alive) { setSupplier(null); setSupplierLoaded(true); } });
    return () => { alive = false; };
  }, [rid, localPo.supplierId]);

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);

  function scheduleSave(nextQty) {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setSavingLines(true);
      setError('');
      try {
        const lines = linesRef.current.map((l) => ({
          ingredientId: l.ingredientId,
          orderedQty: l.packSize ? toStockQty(nextQty[l._id], l.packSize) : (Number(nextQty[l._id]) || 0),
          unitCost: l.unitCost,
          suggestedQty: l.suggestedQty ?? null,
        }));
        const { data } = await updateOrder(rid, localPo._id, { lines });
        setLocalPo(data);
      } catch (err) {
        setError(err?.response?.data?.error || 'Could not save that change');
      } finally {
        setSavingLines(false);
      }
    }, SAVE_DEBOUNCE_MS);
  }

  function onQtyChange(lineId, value) {
    setLineQty((prev) => {
      const next = { ...prev, [lineId]: value };
      scheduleSave(next);
      return next;
    });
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

  async function doSend(via) {
    setSending(true);
    setError('');
    try {
      const { data } = await sendOrder(rid, localPo._id, via);
      if (data.delivered) {
        setLocalPo(data.po || { ...localPo, status: 'sent', sentVia: via });
        setSendPrompt(null);
        onChanged?.();
        return;
      }
      // R1: a whatsapp send with no waLink (no phone on file) falls back to
      // copy, same as "Copy order" itself.
      const link = via === 'email' ? data.mailto : data.waLink;
      if (link) {
        window.open(link, '_blank', 'noopener');
      } else {
        await copyText(data.text);
      }
      setSendPrompt({ via, text: data.text });
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not send this order');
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
    setCancelling(true);
    setError('');
    try {
      await cancelOrder(rid, localPo._id);
      onChanged?.();
      onClose?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not cancel this order');
    } finally {
      setCancelling(false);
    }
  }

  // R1: shown UNLESS the supplier is loaded AND has no phone.
  const showWhatsApp = !(supplierLoaded && !supplier?.phone);
  const showEmail = !!supplier?.email;
  const isDraft = localPo.status === 'draft';
  const isSentLike = localPo.status === 'sent' || localPo.status === 'partial';

  return (
    <SheetShell title={localPo.poNumber} subtitle={STATUS_LABEL[localPo.status] || localPo.status} onClose={onClose}>
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <ul className="space-y-2">
        {(localPo.lines || []).map((l) => (
          <li key={l._id} className="rounded-lg border border-slate-200 p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm font-medium text-slate-900">{l.name}</span>
              {isDraft ? (
                <label className="flex items-center gap-1">
                  <span className="sr-only">Quantity for {l.name}</span>
                  <input
                    type="number" inputMode="decimal" step="any"
                    value={lineQty[l._id] ?? ''}
                    onChange={(e) => onQtyChange(l._id, e.target.value)}
                    className="min-h-[44px] w-20 rounded-lg border border-slate-200 px-2 text-right text-sm"
                  />
                  <span className="text-xs text-slate-500">{l.packSize ? (l.purchaseUnit || 'pack') : l.unit}</span>
                </label>
              ) : (
                <span className="text-xs text-slate-600">{fmt(l.orderedQty)} {l.unit}</span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {savingLines && <p className="mt-1 text-xs text-slate-400">Saving…</p>}

      {isDraft && (
        <div className="mt-4 flex flex-wrap gap-2">
          {showWhatsApp && (
            <button type="button" disabled={sending} onClick={() => doSend('whatsapp')}
                    className="min-h-[44px] flex-1 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white disabled:opacity-40">
              Send on WhatsApp
            </button>
          )}
          {showEmail && (
            <button type="button" disabled={sending} onClick={() => doSend('email')}
                    className="min-h-[44px] flex-1 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 disabled:opacity-40">
              Send by email
            </button>
          )}
          <button type="button" disabled={sending} onClick={() => doSend('manual')}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 disabled:opacity-40">
            Copy order
          </button>
        </div>
      )}

      {sendPrompt && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm font-medium text-amber-900">Did it go?</p>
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
          {/* Task 12 adds Receive here (opens ReceiveSheet). Do not add it in Task 11 — R2. */}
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
