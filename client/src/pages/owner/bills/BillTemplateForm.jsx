import { useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { KIND_LABEL } from './billState.js';

const CYCLES = [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const sel = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 shadow-sm';
const lbl = 'mb-1 block text-sm font-medium text-gray-700';

/**
 * The first due date on or after `todayYmd` — mirrors the server, which never
 * generates a due date before the day a bill is created (UtilityBill.startsOn).
 */
export function firstDueDate({ cycle, startMonth, dueDay }, todayYmd) {
  const day = Number(dueDay);
  if (!todayYmd || !Number.isInteger(day) || day < 1 || day > 31) return null;
  if (cycle !== 'monthly' && !startMonth) return null;
  let [y, m] = todayYmd.split('-').map(Number);
  for (let i = 0; i < 24; i += 1) {
    const falls = cycle === 'quarterly' ? (((m - startMonth) % 3) + 3) % 3 === 0
      : cycle === 'yearly' ? m === Number(startMonth) : true;
    if (falls) {
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const ymd = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
      if (ymd >= todayYmd) return ymd;
    }
    if (m === 12) { y += 1; m = 1; } else m += 1;
  }
  return null;
}

const longDate = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

/**
 * Add / edit a recurring bill. `onSave(body)` should throw on failure; the
 * server's message is shown. `todayYmd` (the outlet's today, from the server)
 * drives the "First reminder" hint on a new bill.
 */
export default function BillTemplateForm({ initial, categories = [], onSave, onCancel, todayYmd }) {
  const [f, setF] = useState({
    name: initial?.name || '',
    kind: initial?.kind || 'rent',
    cycle: initial?.cycle || 'monthly',
    startMonth: initial?.startMonth ? String(initial.startMonth) : '',
    dueDay: initial?.dueDay ?? 1,
    usualAmount: initial?.usualAmount ?? '',
    expenseCategoryId: initial?.expenseCategoryId || '',
    paidTo: initial?.paidTo || '',
    accountRef: initial?.accountRef || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const firstDue = firstDueDate({ ...f, startMonth: Number(f.startMonth) || null }, todayYmd);

  const submit = async (e) => {
    e.preventDefault();
    if (!f.name.trim()) { setError('Give the bill a name.'); return; }
    const body = { name: f.name.trim(), kind: f.kind, cycle: f.cycle, dueDay: Number(f.dueDay) };
    if (f.cycle !== 'monthly' && f.startMonth) body.startMonth = Number(f.startMonth);
    if (f.usualAmount !== '') body.usualAmount = Number(f.usualAmount);
    else if (initial?.usualAmount != null) body.usualAmount = null; // cleared on edit
    if (f.expenseCategoryId) body.expenseCategoryId = f.expenseCategoryId;
    body.paidTo = f.paidTo.trim();
    body.accountRef = f.accountRef.trim();
    setBusy(true); setError('');
    try { await onSave(body); } catch (err) { setError(err?.response?.data?.error || 'Could not save this bill.'); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={initial ? 'Edit bill' : 'Add bill'}>
      <form onSubmit={submit} className="max-h-[90vh] w-full space-y-3 overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:max-w-md sm:rounded-2xl">
        <h2 className="text-lg font-semibold text-gray-900">{initial ? 'Edit bill' : 'Add bill'}</h2>
        {error && <Alert>{error}</Alert>}
        <Input id="bill-name" label="Name" value={f.name} onChange={set('name')} placeholder="Shop rent" />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="bill-kind" className={lbl}>Type</label>
            <select id="bill-kind" className={sel} value={f.kind} onChange={set('kind')}>
              {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="bill-cycle" className={lbl}>Repeats</label>
            <select id="bill-cycle" className={sel} value={f.cycle} onChange={set('cycle')}>
              {CYCLES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input id="bill-due-day" label="Due day of month" type="number" min="1" max="31" value={f.dueDay} onChange={set('dueDay')} />
          <Input id="bill-usual-amount" label="Usual amount" type="number" min="0" value={f.usualAmount} onChange={set('usualAmount')} />
        </div>
        {f.cycle !== 'monthly' && (
          <div>
            <label htmlFor="bill-start-month" className={lbl}>First month</label>
            <select id="bill-start-month" className={sel} value={f.startMonth} onChange={set('startMonth')}>
              <option value="">Pick a month</option>
              {MONTHS.map((name, i) => <option key={name} value={String(i + 1)}>{name}</option>)}
            </select>
          </div>
        )}
        {!initial && firstDue && <p className="text-sm text-gray-600">First reminder: {longDate(firstDue)}</p>}
        {categories.length > 0 && (
          <label className="block text-sm font-medium text-gray-700">Expense category (optional)
            <select className={sel} value={f.expenseCategoryId} onChange={set('expenseCategoryId')}>
              <option value="">Default for this type</option>
              {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <Input label="Pay to" value={f.paidTo} onChange={set('paidTo')} />
        <Input label="Account / consumer number" value={f.accountRef} onChange={set('accountRef')} />
        <div className="flex gap-2 pt-1">
          <Button type="submit" disabled={busy} loading={busy}>Save</Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </div>
  );
}
