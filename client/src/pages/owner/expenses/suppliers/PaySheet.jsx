import { useEffect, useMemo, useState } from 'react';
import Button from '../../../../components/ui/Button.jsx';

/**
 * Pay a supplier. Shared by the outlet (base = { supplierId }) and the chain
 * console (base = { chainSupplierId }). The server's preview decides the default
 * oldest-first split; unticking a bill switches to an explicit list of the
 * still-ticked bills. Whatever is not on a bill stays as an advance.
 */
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const todayYmd = () => new Date().toLocaleDateString('en-CA');

export default function PaySheet({ open, title, base, preview, submit, allowReserve = false, onClose, onPaid }) {
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('cash');
  const [cashSource, setCashSource] = useState('drawer');
  const [date, setDate] = useState(todayYmd());
  const [note, setNote] = useState('');
  const [plan, setPlan] = useState(null);
  const [unticked, setUnticked] = useState(new Set());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const amt = Number(amount);
  const explicit = useMemo(() => {
    if (!plan || unticked.size === 0) return undefined;
    let left = Math.round(amt * 100);
    const out = [];
    for (const b of [...plan.bills].sort((x, y) => new Date(x.occurredAt) - new Date(y.occurredAt))) {
      if (unticked.has(b.expenseId) || left <= 0) continue;
      const take = Math.min(Math.round(b.due * 100), left);
      out.push({ expenseId: b.expenseId, amount: take / 100 });
      left -= take;
    }
    return out;
  }, [plan, unticked, amt]);

  useEffect(() => {
    if (!open || !(amt > 0)) { setPlan(null); return undefined; }
    const t = setTimeout(() => {
      preview({ ...base, amount: amt, mode, ...(explicit ? { allocations: explicit } : {}) })
        .then((p) => { setPlan(p); setError(''); })
        .catch((e) => setError(e?.response?.data?.error || 'Could not work out the bills'));
    }, 250);
    return () => clearTimeout(t);
  }, [open, amt, mode, explicit, base, preview]);

  if (!open) return null;
  const allocated = new Map((plan?.allocations || []).map((a) => [a.expenseId, a.amount]));

  async function pay() {
    if (!(amt > 0)) { setError('Enter the amount paid'); return; }
    setSaving(true); setError('');
    try {
      const paidAt = date === todayYmd() ? undefined : new Date(`${date}T12:00:00`).toISOString();
      await submit({ ...base, amount: amt, mode, ...(mode === 'cash' && allowReserve ? { cashSource } : {}), ...(paidAt ? { paidAt } : {}), note: note.trim(), ...(explicit ? { allocations: explicit } : {}) });
      onPaid?.();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not record the payment');
    } finally { setSaving(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-gray-500 hover:bg-gray-100">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-800">Amount</span>
            <input aria-label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
              className="w-full rounded-lg border border-gray-300 px-3 py-2" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-800">Date</span>
            <input type="date" aria-label="Date" value={date} max={todayYmd()} onChange={(e) => setDate(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2" />
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block font-medium text-gray-800">Paid by</span>
            <select aria-label="Paid by" value={mode === 'cash' ? `cash:${cashSource}` : mode}
              onChange={(e) => { const [m, s] = e.target.value.split(':'); setMode(m); if (s) setCashSource(s); }}
              className="w-full rounded-lg border border-gray-300 px-3 py-2">
              <option value="cash:drawer">{allowReserve ? 'Cash from drawer' : 'Cash'}</option>
              {allowReserve && <option value="cash:reserve">Cash from reserve</option>}
              <option value="upi">UPI</option>
              <option value="bank">Bank transfer</option>
              <option value="card">Card</option>
            </select>
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block font-medium text-gray-800">Note</span>
            <input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="w-full rounded-lg border border-gray-300 px-3 py-2" />
          </label>
        </div>

        {plan && (
          <div className="mt-4">
            <p className="mb-2 text-sm font-medium text-gray-800">Bills this clears</p>
            {plan.bills.length === 0 && <p className="text-sm text-gray-500">No unpaid bills.</p>}
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
              {[...plan.bills].sort((x, y) => new Date(x.occurredAt) - new Date(y.occurredAt)).map((b) => {
                const ticked = !unticked.has(b.expenseId);
                const label = `Bill of ${new Date(b.occurredAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }).replace(/\.$/, '')}`;
                return (
                  <li key={b.expenseId} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" aria-label={`${label} ${inr(b.due)}`} checked={ticked}
                        onChange={() => setUnticked((s) => { const n = new Set(s); if (n.has(b.expenseId)) n.delete(b.expenseId); else n.add(b.expenseId); return n; })} />
                      <span>{day(b.occurredAt)} · due {inr(b.due)}{b.pending && <span className="ml-1 text-amber-700">(awaiting approval)</span>}</span>
                    </label>
                    <span className="font-medium">{allocated.has(b.expenseId) ? inr(allocated.get(b.expenseId)) : '—'}</span>
                  </li>
                );
              })}
            </ul>
            {plan.unallocated > 0 && <p className="mt-2 text-sm text-gray-600">{inr(plan.unallocated)} stays as advance with this supplier.</p>}
          </div>
        )}

        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={pay} disabled={saving || !(amt > 0)}>{saving ? 'Saving...' : `Pay ${inr(amt)}`}</Button>
        </div>
      </div>
    </div>
  );
}
