import { useEffect, useMemo, useRef, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import BillLines, { newKey } from './BillLines.jsx';
import BillFiles from './BillFiles.jsx';
import ExtractionPanel from './ExtractionPanel.jsx';
import MatchChip from './MatchChip.jsx';
import { computeBill } from './billMath.js';
import { fmt } from '../format.js';
import {
  getBill, createBill, extractBill, updateBill, postBill, voidBill, uploadBillFile, removeBillFile, MAX_BILL_UPLOAD_BYTES, shrinkBillFile,
} from '../../../../../api/billsV2.js';
import { listSuppliersV2, createSupplierV2 } from '../../../../../api/suppliersV2.js';

const STATUS_LABEL = { draft: 'Draft', extracting: 'Reading…', review: 'To review', failed: 'Could not read', posted: 'Posted', voided: 'Voided' };
const EDITABLE = new Set(['draft', 'review', 'failed']);
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const errorOf = (err, fallback) => err?.response?.data?.error || fallback;
const toDateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

// Server lines carry ids only; names and stock units come from getBill's
// `ingredients` and from items picked in this session. Row keys are kept by
// position so a save does not remount every row (and drop focus).
function linesFromBill(bill, info, prev = []) {
  return (bill?.lines || []).map((l, i) => {
    const ing = l.ingredientId ? info.get(String(l.ingredientId)) : null;
    return {
      ...l, key: prev[i]?.key ?? newKey(),
      ingredientName: ing?.name || l.description, ingredientUnit: ing?.unit || null,
      mrp: l.mrp ?? '', discount: l.discount || '', packSize: l.packSize ?? '',
    };
  });
}

// Strip client-only keys and turn blanks into numbers/nulls the server expects.
function toPayloadLine(l) {
  const n = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  return {
    ingredientId: l.ingredientId || null, supplierItemId: l.supplierItemId || null, description: l.description || '',
    hsnCode: l.hsnCode || null, billedQty: Number(l.billedQty) || 0, billedUnit: l.billedUnit || null, packSize: n(l.packSize),
    mrp: n(l.mrp), unitPrice: Number(l.unitPrice) || 0, discount: Number(l.discount) || 0, gstRatePercent: n(l.gstRatePercent),
    cess: Number(l.cess) || 0, billedLineTotal: n(l.billedLineTotal), match: l.match,
  };
}

/**
 * Add, review, post and void a supplier bill (spec §8 #5). `children` renders
 * extra panels above the form.
 */
export default function BillSheet({ rid, billId, onClose, onChanged, extractionEnabled = false, renderMatch, children }) {
  const [bill, setBill] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [form, setForm] = useState({ supplierId: '', invoiceNumber: '', invoiceDate: '', taxMode: '', billedGrandTotal: '' });
  const [lines, setLines] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState('');
  const [existingId, setExistingId] = useState(null); // a duplicate refusal names the posted twin
  const [busy, setBusy] = useState(false);
  const [confirmPost, setConfirmPost] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [fileNote, setFileNote] = useState('');
  const busyRef = useRef(false);
  const infoRef = useRef(new Map());

  function remember(list = []) { for (const i of list) infoRef.current.set(String(i._id), { name: i.name, unit: i.unit }); }

  function adopt(b) {
    setBill(b);
    setForm({
      supplierId: b.supplierId || '', invoiceNumber: b.invoiceNumber || '', invoiceDate: toDateInput(b.invoiceDate),
      taxMode: b.taxMode || '', billedGrandTotal: b.totals?.billedGrandTotal ?? '',
    });
    setLines((prev) => linesFromBill(b, infoRef.current, prev));
  }

  useEffect(() => {
    let alive = true;
    listSuppliersV2(rid).then(({ data }) => { if (alive) setSuppliers(data?.suppliers || []); }).catch(() => {});
    if (billId) {
      getBill(rid, billId)
        .then(({ data }) => { if (alive) { remember(data.ingredients); adopt(data.bill); } })
        .catch((err) => { if (alive) showError(err, 'Could not load this bill'); });
    }
    return () => { alive = false; };
  }, [rid, billId]); // eslint-disable-line react-hooks/exhaustive-deps

  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (bill?.status !== 'extracting') return undefined;
    let polls = 0;
    setStalled(false);
    const t = setInterval(async () => {
      polls += 1;
      if (polls > 100) { clearInterval(t); setStalled(true); return; }
      try {
        const { data } = await getBill(rid, bill._id);
        if (data.bill.status !== 'extracting') { remember(data.ingredients); adopt(data.bill); onChanged?.(); }
      } catch { /* keep polling */ }
    }, 3000);
    return () => clearInterval(t);
  }, [bill?.status, bill?._id, rid]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = bill?.status || 'draft';
  const editable = EDITABLE.has(status);
  const locked = !editable || busy; // no typing into rows a save is about to replace
  // '' = "from supplier": the server decides on save; until then preview with the last known split.
  const taxMode = form.taxMode || bill?.taxMode || 'intra';
  const preview = useMemo(() => computeBill(lines, taxMode), [lines, taxMode]);

  function showError(err, fallback) {
    setError(errorOf(err, fallback));
    setExistingId(err?.response?.data?.existingId || null);
  }

  async function run(fn) {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setExistingId(null);
    try { return await fn(); } finally { busyRef.current = false; setBusy(false); }
  }

  function payload() {
    return {
      supplierId: form.supplierId || null, invoiceNumber: form.invoiceNumber, invoiceDate: form.invoiceDate || null,
      ...(form.taxMode ? { taxMode: form.taxMode } : {}),
      billedGrandTotal: form.billedGrandTotal === '' ? null : Number(form.billedGrandTotal),
      lines: lines.map(toPayloadLine),
    };
  }

  async function save() {
    if (billId && !bill) throw new Error('This bill has not loaded yet');
    const { data } = bill?._id ? await updateBill(rid, bill._id, payload()) : await createBill(rid, payload());
    adopt(data.bill);
    setWarnings(data.warnings || []);
    onChanged?.();
    return data.bill;
  }

  const onSave = () => run(async () => { try { await save(); } catch (err) { showError(err, 'Could not save this bill'); } });

  // Save first so the confirmation describes exactly what will post.
  const onAskPost = () => run(async () => {
    try { await save(); setConfirmPost(true); } catch (err) { showError(err, 'Could not save this bill'); }
  });

  const onPost = () => run(async () => {
    try {
      const saved = await save();
      const { data } = await postBill(rid, saved._id);
      adopt(data.bill);
      setWarnings(data.warnings || []);
      setConfirmPost(false);
      onChanged?.();
    } catch (err) {
      setConfirmPost(false);
      showError(err, 'Could not post this bill');
    }
  });

  const onVoid = () => run(async () => {
    try {
      const { data } = await voidBill(rid, bill._id, reason);
      adopt(data.bill);
      setVoiding(false);
      onChanged?.();
    } catch (err) { showError(err, 'Could not void this bill'); }
  });

  const onAddFile = (original) => run(async () => {
    setFileNote('');
    try {
      const file = await shrinkBillFile(original);
      if (file.size > MAX_BILL_UPLOAD_BYTES) {
        setError(file.type === 'application/pdf'
          ? 'This PDF is over 1 MB — photograph the pages instead'
          : 'This photo is too large — retake it closer to the bill');
        return;
      }
      const target = bill?._id ? bill : await save();
      const { data } = await uploadBillFile(rid, target._id, file);
      setBill(data.bill);
      if (data.duplicateOf) setFileNote(`This file is already on bill ${data.duplicateOf.invoiceNumber || '(no number)'}`);
    } catch (err) { showError(err, 'Could not upload this file'); }
  });

  const onRemoveFile = (index) => run(async () => {
    try { const { data } = await removeBillFile(rid, bill._id, index); setBill(data.bill); } catch (err) { showError(err, 'Could not remove this file'); }
  });

  const onRead = () => run(async () => {
    try {
      await extractBill(rid, bill._id);
      const { data } = await getBill(rid, bill._id);
      remember(data.ingredients);
      adopt(data.bill);
    } catch (err) { showError(err, 'Could not start reading this bill'); }
  });
  const onManual = () => run(async () => { try { await save(); } catch (err) { showError(err, 'Could not save this bill'); } });
  const onAddSupplier = () => run(async () => {
    try {
      const { data } = await createSupplierV2(rid, { name: bill.supplierNameRaw, ...(bill.supplierGstinRaw ? { gstin: bill.supplierGstinRaw } : {}) });
      setSuppliers((list) => [...list, data]);
      setForm((f) => ({ ...f, supplierId: data._id, taxMode: '' }));
    } catch (err) { showError(err, 'Could not add this supplier'); }
  });

  const onLinesChange = (updater) => setLines((prev) => {
    const next = typeof updater === 'function' ? updater(prev) : updater;
    remember(next.filter((l) => l.ingredientId && l.ingredientUnit).map((l) => ({ _id: l.ingredientId, name: l.ingredientName, unit: l.ingredientUnit })));
    return next;
  });

  if (billId && !bill) {
    return (
      <SheetShell title="Bill" onClose={onClose} wide>
        {error ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>}
      </SheetShell>
    );
  }

  const stockSummary = preview.lines.filter((l) => l.stockQty > 0)
    .map((l) => `${fmt(l.stockQty)} ${l.ingredientUnit || l.billedUnit || ''} of ${l.ingredientName || l.description}`.replace(/\s+/g, ' ')).join(', ');
  const matchRenderer = renderMatch || ((l, patch) => (
    <MatchChip rid={rid} supplierId={form.supplierId || null} line={l} onPatch={patch} readOnly={!editable} />
  ));
  const unresolved = lines.filter((l) => ['unmatched', 'suggested'].includes(l.match?.status)).length;
  const checks = [...(bill?.checks || []), ...warnings];

  return (
    <SheetShell title={bill?.invoiceNumber ? `Bill ${bill.invoiceNumber}` : 'Add bill'} subtitle={STATUS_LABEL[status]} onClose={onClose} wide>
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {error && existingId && (
        <a href={`/inventory/bills?bill=${existingId}`} className="-mt-2 mb-3 inline-block text-sm text-sky-700 underline">Open the posted bill</a>
      )}
      {checks.length > 0 && (
        <ul className="mb-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {checks.map((c, i) => <li key={`${i}-${c}`}>{c}</li>)}
        </ul>
      )}
      <ExtractionPanel bill={bill} extractionEnabled={extractionEnabled} onRead={onRead} onManual={onManual} busy={busy} stalled={stalled} />
      {children}

      <div className="grid grid-cols-2 gap-2">
        <label className="col-span-2 text-xs">Supplier
          <select aria-label="Supplier" disabled={locked} value={form.supplierId}
                  onChange={(e) => setForm((f) => ({ ...f, supplierId: e.target.value, taxMode: '' }))}
                  className="mt-1 w-full rounded border px-2 py-2 text-sm">
            <option value="">Pick supplier</option>
            {suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
        </label>
        <div className="col-span-2 -mt-1 empty:hidden">
          {editable && !form.supplierId && bill?.supplierNameRaw && (
            <button type="button" disabled={busy} onClick={onAddSupplier} className="mt-1 min-h-[44px] text-sm text-sky-700 underline">
              Add {bill.supplierNameRaw} as a supplier
            </button>
          )}
        </div>
        <label className="text-xs">Bill number
          <input aria-label="Bill number" disabled={locked} value={form.invoiceNumber}
                 onChange={(e) => setForm((f) => ({ ...f, invoiceNumber: e.target.value }))} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
        </label>
        <label className="text-xs">Bill date
          <input aria-label="Bill date" type="date" disabled={locked} value={form.invoiceDate}
                 onChange={(e) => setForm((f) => ({ ...f, invoiceDate: e.target.value }))} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
        </label>
        <label className="text-xs">Tax
          <select aria-label="Tax" disabled={locked} value={form.taxMode}
                  onChange={(e) => setForm((f) => ({ ...f, taxMode: e.target.value }))} className="mt-1 w-full rounded border px-2 py-2 text-sm">
            <option value="">From supplier's GSTIN</option>
            <option value="intra">CGST + SGST (same state)</option>
            <option value="inter">IGST (other state)</option>
            <option value="unregistered">No GST</option>
          </select>
        </label>
        <label className="text-xs">Total on the bill ₹
          <input aria-label="Total on the bill" inputMode="decimal" disabled={locked} value={form.billedGrandTotal}
                 onChange={(e) => setForm((f) => ({ ...f, billedGrandTotal: e.target.value }))} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
        </label>
      </div>
      {editable && !form.taxMode && <p className="mt-1 text-xs text-slate-500">The tax split is set from the supplier when you save.</p>}

      <BillFiles files={bill?.files || []} onAdd={onAddFile} onRemove={onRemoveFile} readOnly={!editable} busy={busy} />
      {fileNote && <p className="mt-1 text-sm text-amber-700">{fileNote}</p>}

      <BillLines rid={rid} supplierId={form.supplierId || null} lines={lines} taxMode={taxMode}
                 onChange={onLinesChange} readOnly={locked} renderMatch={bill?.source === 'upload' ? matchRenderer : renderMatch} />

      <dl className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-sm">
        <div className="flex justify-between"><dt>Taxable</dt><dd className="tabular-nums">{money(preview.totals.taxable)}</dd></div>
        {taxMode === 'inter'
          ? <div className="flex justify-between"><dt>IGST</dt><dd className="tabular-nums">{money(preview.totals.igst)}</dd></div>
          : <div className="flex justify-between"><dt>CGST + SGST</dt><dd className="tabular-nums">{money(preview.totals.cgst + preview.totals.sgst)}</dd></div>}
        {preview.totals.roundOff !== 0 && <div className="flex justify-between"><dt>Round off</dt><dd className="tabular-nums">{money(preview.totals.roundOff)}</dd></div>}
        <div className="flex justify-between font-semibold"><dt>Total</dt><dd className="tabular-nums">{money(preview.totals.grandTotal)}</dd></div>
      </dl>

      {editable && !confirmPost && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} onClick={onSave} className="min-h-[44px] rounded-lg border border-slate-300 text-sm">Save</button>
          <button type="button" disabled={busy || status === 'failed' || unresolved > 0} onClick={onAskPost}
                  className="min-h-[44px] rounded-lg bg-emerald-600 text-sm font-medium text-white">Post bill</button>
        </div>
      )}
      {editable && !confirmPost && unresolved > 0 && <p className="mt-1 text-xs text-amber-700">{unresolved} {unresolved === 1 ? 'line needs' : 'lines need'} an item</p>}
      {confirmPost && (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm">
          <p>{bill?.stockPosted === false
            ? 'Posting records this bill and updates prices. The delivery already added the stock.'
            : `Posting adds ${stockSummary || 'nothing'} to stock.`}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirmPost(false)} className="min-h-[44px] rounded-lg border border-slate-300">Cancel</button>
            <button type="button" disabled={busy} onClick={onPost} className="min-h-[44px] rounded-lg bg-emerald-600 font-medium text-white">Yes, post</button>
          </div>
        </div>
      )}
      {status === 'posted' && !voiding && (
        <button type="button" onClick={() => setVoiding(true)} className="mt-4 min-h-[44px] w-full rounded-lg border border-red-300 text-sm text-red-700">Void bill</button>
      )}
      {voiding && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
          <label className="text-xs">Reason
            <input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded border px-2 py-2" />
          </label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setVoiding(false)} className="min-h-[44px] rounded-lg border border-slate-300">Cancel</button>
            <button type="button" disabled={busy || !reason.trim()} onClick={onVoid} className="min-h-[44px] rounded-lg bg-red-600 font-medium text-white">{bill?.stockPosted === false ? 'Void bill' : 'Void and remove stock'}</button>
          </div>
        </div>
      )}
      {status === 'voided' && bill?.voidReason && <p className="mt-3 text-sm text-slate-600">Voided: {bill.voidReason}</p>}
    </SheetShell>
  );
}
