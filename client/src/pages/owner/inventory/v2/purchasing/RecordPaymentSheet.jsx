import { useEffect, useMemo, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import { supplierLedger, recordSupplierPayment } from '../../../../../api/suppliersV2.js';
import { listExpenseCategories } from '../../../../../api/expenses.js';
import { money } from './money.js';

const MODES = [['upi', 'UPI'], ['cash', 'Cash'], ['bank', 'Bank transfer'], ['card', 'Card']];
const toPaise = (v) => Math.round((Number(v) || 0) * 100);
const PURCHASE_CAT = /purchase|raw|vegetable|grocery|supplier|vendor/i;
const todayYmd = () => new Date().toLocaleDateString('en-CA');

/** Fill unpaid bills oldest first (same order the server uses) — mirrors defaultAllocations. */
function fillOldest(bills, amount) {
  let rem = toPaise(amount);
  const out = {};
  for (const b of bills) {
    const t = Math.min(rem, toPaise(b.outstanding));
    out[b.billId] = t > 0 ? String(t / 100) : '';
    rem -= Math.max(t, 0);
  }
  return out;
}

/** Record a payment to a supplier against its bills (spec §15.3, #13). */
export default function RecordPaymentSheet({ rid, supplierId, supplierName, onClose, onSaved }) {
  const [bills, setBills] = useState([]);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({ amount: '', paymentMode: 'upi', cashSource: 'drawer', paidAt: todayYmd(), reference: '', expenseCategoryId: '' });
  const [alloc, setAlloc] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([supplierLedger(rid, supplierId), listExpenseCategories(rid).catch(() => ({ data: {} }))]).then(([l, c]) => {
      if (!live) return;
      const open = (l.data?.bills || []).filter((b) => b.outstanding > 0)
        .sort((a, b) => new Date(a.dueAt || a.invoiceDate) - new Date(b.dueAt || b.invoiceDate) || new Date(a.invoiceDate) - new Date(b.invoiceDate));
      setBills(open);
      setLoaded(true);
      const cats = c.data?.categories || [];
      setCategories(cats);
      const pick = cats.find((x) => PURCHASE_CAT.test(x.name));
      if (pick) setForm((f) => ({ ...f, expenseCategoryId: pick._id }));
    }).catch((err) => { if (live) setError(err?.response?.data?.error || 'Could not load bills'); });
    return () => { live = false; };
  }, [rid, supplierId]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setAmount = (e) => {
    const v = e.target.value;
    setForm((f) => ({ ...f, amount: v }));
    setAlloc(fillOldest(bills, v));
  };
  const allocated = useMemo(() => Object.values(alloc).reduce((s, v) => s + toPaise(v), 0), [alloc]);

  async function save() {
    setError('');
    if (!loaded) return;
    if (!(Number(form.amount) > 0)) { setError('Enter the amount paid'); return; }
    if (allocated > toPaise(form.amount)) { setError('Allocated more than the amount paid'); return; }
    setBusy(true);
    try {
      const { data } = await recordSupplierPayment(rid, supplierId, {
        amount: Number(form.amount),
        paymentMode: form.paymentMode,
        ...(form.paymentMode === 'cash' ? { cashSource: form.cashSource } : {}),
        paidAt: form.paidAt,
        reference: form.reference.trim(),
        ...(form.expenseCategoryId ? { expenseCategoryId: form.expenseCategoryId } : {}),
        allocations: bills.filter((b) => toPaise(alloc[b.billId]) > 0).map((b) => ({ invoiceId: b.billId, amount: Number(alloc[b.billId]) })),
      });
      // A manager payment over the approval threshold is saved pending; the
      // ledger lists it as awaiting approval, so it still counts as saved.
      onSaved({ pending: data?.pending === true });
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save the payment');
    } finally {
      setBusy(false);
    }
  }

  const input = 'mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400';
  return (
    <SheetShell title={`Pay ${supplierName}`} onClose={onClose}>
      <label htmlFor="pay-amount" className="block text-xs font-medium text-slate-600">Amount paid</label>
      <input id="pay-amount" type="number" inputMode="decimal" min="0" step="0.01" value={form.amount} onChange={setAmount} disabled={!loaded} className={input} />
      {!loaded && !error && <p className="mt-1 text-xs text-slate-500">Loading bills…</p>}

      <label htmlFor="pay-mode" className="mt-3 block text-xs font-medium text-slate-600">Paid by</label>
      <select id="pay-mode" value={form.paymentMode} onChange={set('paymentMode')} className={input}>
        {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>

      {form.paymentMode === 'cash' && (
        <>
          <label htmlFor="pay-cash" className="mt-3 block text-xs font-medium text-slate-600">Cash from</label>
          <select id="pay-cash" value={form.cashSource} onChange={set('cashSource')} className={input}>
            <option value="drawer">Cash drawer</option>
            <option value="reserve">Reserve (not the drawer)</option>
          </select>
        </>
      )}

      <label htmlFor="pay-date" className="mt-3 block text-xs font-medium text-slate-600">Date</label>
      <input id="pay-date" type="date" max={todayYmd()} value={form.paidAt} onChange={set('paidAt')} className={input} />

      <label htmlFor="pay-ref" className="mt-3 block text-xs font-medium text-slate-600">Reference</label>
      <input id="pay-ref" value={form.reference} onChange={set('reference')} placeholder="UTR / cheque no." className={input} />

      <label htmlFor="pay-cat" className="mt-3 block text-xs font-medium text-slate-600">Expense category</label>
      <select id="pay-cat" value={form.expenseCategoryId} onChange={set('expenseCategoryId')} className={input}>
        <option value="">None</option>
        {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
      </select>

      {bills.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-medium text-slate-900">Towards bills</h3>
          <ul className="mt-2 space-y-2">
            {bills.map((b) => (
              <li key={b.billId} className="flex items-center justify-between gap-2 text-sm">
                <span>{b.invoiceNumber || '(no number)'} · {money(b.outstanding)} left</span>
                <input type="number" inputMode="decimal" min="0" step="0.01" aria-label={`Pay towards ${b.invoiceNumber || '(no number)'}`}
                       value={alloc[b.billId] ?? ''} onChange={(e) => setAlloc((a) => ({ ...a, [b.billId]: e.target.value }))}
                       className="min-h-[44px] w-28 rounded-lg border border-slate-200 px-2 text-right text-sm" />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">
            {money(allocated / 100)} towards bills{toPaise(form.amount) > allocated ? ` · ${money((toPaise(form.amount) - allocated) / 100)} on account` : ''}
          </p>
        </>
      )}

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onClose} className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700">Back</button>
        <button type="button" onClick={save} disabled={busy || !loaded}
                className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40">
          {busy ? 'Saving…' : 'Save payment'}
        </button>
      </div>
    </SheetShell>
  );
}
