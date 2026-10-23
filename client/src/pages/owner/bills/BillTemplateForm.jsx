import { useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { KIND_LABEL } from './billState.js';

const CYCLES = [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']];
const sel = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 shadow-sm';

/** Add / edit a recurring bill. `onSave(body)` should throw on failure; the server's message is shown. */
export default function BillTemplateForm({ initial, categories = [], onSave, onCancel }) {
  const [f, setF] = useState({
    name: initial?.name || '',
    kind: initial?.kind || 'rent',
    cycle: initial?.cycle || 'monthly',
    startMonth: initial?.startMonth || '',
    dueDay: initial?.dueDay ?? 1,
    usualAmount: initial?.usualAmount ?? '',
    expenseCategoryId: initial?.expenseCategoryId || '',
    paidTo: initial?.paidTo || '',
    accountRef: initial?.accountRef || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!f.name.trim()) { setError('Give the bill a name.'); return; }
    const body = { name: f.name.trim(), kind: f.kind, cycle: f.cycle, dueDay: Number(f.dueDay) };
    if (f.startMonth) body.startMonth = f.startMonth;
    if (f.usualAmount !== '') body.usualAmount = Number(f.usualAmount);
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
        <Input label="Name" value={f.name} onChange={set('name')} placeholder="Shop rent" />
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-medium text-gray-700">Type
            <select className={sel} value={f.kind} onChange={set('kind')}>
              {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-gray-700">Repeats
            <select className={sel} value={f.cycle} onChange={set('cycle')}>
              {CYCLES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Due day of month" type="number" min="1" max="31" value={f.dueDay} onChange={set('dueDay')} />
          <Input label="Usual amount" type="number" min="0" value={f.usualAmount} onChange={set('usualAmount')} />
        </div>
        {f.cycle !== 'monthly' && <Input label="First month" type="month" value={f.startMonth} onChange={set('startMonth')} />}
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
