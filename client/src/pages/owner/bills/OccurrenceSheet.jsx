import { useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import { STATE_LABEL, STATE_VARIANT, KIND_LABEL, dueText, inr, ymdOf } from './billState.js';

const errText = (err, fallback) => err?.response?.data?.error || fallback;
const todayLocal = () => new Date().toLocaleDateString('en-CA');

const OUTLET_MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank']];
const CHAIN_MODES = OUTLET_MODES.filter(([k]) => k !== 'cash');

function Chips({ options, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([k, text]) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          onClick={() => onChange(k)}
          className={`rounded-full border px-3 py-1 text-sm ${value === k ? 'border-primary-600 bg-primary-600 text-white' : 'border-gray-300 bg-white text-gray-700'}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/**
 * Bottom sheet for one occurrence. `api` is the occurrence-level calls already
 * bound to a scope ({ editOccurrence, payOccurrence, unpayOccurrence, skipOccurrence,
 * uploadReceipt? }) — outlet and chain pages pass their own. `mode` 'chain' offers
 * no Cash and never shows Drawer/Reserve; `todayYmd` is the OUTLET's today and
 * seeds the paid-on date.
 */
export default function OccurrenceSheet({
  occurrence, role, onDone, api, mode = 'outlet', todayYmd,
  // Chain members carry finer powers than a role: canPay = Mark paid / Edit this
  // month, canManage = Skip / Mark unpaid. The outlet keeps its old rule.
  canPay = true, canManage,
}) {
  const o = occurrence;
  const owner = canManage !== undefined ? canManage : role === 'owner';
  const modes = mode === 'chain' ? CHAIN_MODES : OUTLET_MODES;
  const [view, setView] = useState('main'); // main | edit | pay
  const [amount, setAmount] = useState(String(o.amount ?? ''));
  const [dueDate, setDueDate] = useState(ymdOf(o.dueDate));
  const [paidOn, setPaidOn] = useState(todayYmd || todayLocal());
  const [payMode, setPayMode] = useState(modes[0][0]);
  const [cashSource, setCashSource] = useState('drawer');
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); onDone?.(); } catch (e) { setError(errText(e, 'Something went wrong.')); } finally { setBusy(false); }
  };

  // Only what changed goes up: the server marks each sent field as an owner
  // edit (template changes then spare it), and a blank amount means "no amount".
  const saveEdit = () => {
    const body = {};
    const nextAmount = String(amount).trim() === '' ? null : Number(amount);
    if (nextAmount !== (o.amount ?? null)) body.amount = nextAmount;
    if (dueDate !== ymdOf(o.dueDate)) body.dueDate = dueDate;
    if (!Object.keys(body).length) { setView('main'); return undefined; }
    return run(() => api.editOccurrence(o._id, body));
  };
  const pay = () => run(async () => {
    const body = { amount: Number(amount), paidOn, mode: payMode };
    if (payMode === 'cash' && mode !== 'chain') body.cashSource = cashSource;
    if (note.trim()) body.note = note.trim();
    if (file && api.uploadReceipt) {
      const up = await api.uploadReceipt(file);
      const url = up?.url || up?.receiptUrl;
      if (url) body.receiptUrl = url;
    }
    await api.payOccurrence(o._id, body);
  });

  const open = o.state !== 'paid' && o.state !== 'skipped';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={o.billName}>
      <div className="max-h-[90vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:max-w-md sm:rounded-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">{o.billName}</h2>
            <p className="text-sm text-gray-500">
              {KIND_LABEL[o.kind] || o.kind}{o.branchName ? ` · ${o.branchName}` : ''} · {ymdOf(o.dueDate)}
              {dueText(o, todayYmd) ? ` · ${dueText(o, todayYmd)}` : ''}
            </p>
          </div>
          <Badge variant={STATE_VARIANT[o.state]}>{STATE_LABEL[o.state]}</Badge>
        </div>
        <p className="mt-2 text-2xl font-bold text-gray-900">{inr(o.amount)}</p>
        {o.paidTo && <p className="text-sm text-gray-600">Pay to: {o.paidTo}</p>}
        {o.accountRef && <p className="text-sm text-gray-600">Account / consumer no: {o.accountRef}</p>}
        {o.state === 'paid' && o.paid && (
          <p className="mt-2 text-sm text-gray-600">
            Paid {inr(o.paid.amount)} by {o.paid.mode}{o.paid.byName ? ` (${o.paid.byName})` : ''}
            {o.expenseApproval === 'pending' && ' - Awaiting approval'}
          </p>
        )}

        {error && <div className="mt-3"><Alert>{error}</Alert></div>}

        {view === 'main' && (
          <div className="mt-4 flex flex-wrap gap-2">
            {open && canPay && <Button disabled={busy} onClick={() => setView('pay')}>Mark paid</Button>}
            {open && canPay && <Button variant="secondary" disabled={busy} onClick={() => setView('edit')}>Edit this month</Button>}
            {open && owner && <Button variant="secondary" disabled={busy} onClick={() => run(() => api.skipOccurrence(o._id))}>Skip</Button>}
            {o.state === 'paid' && owner && <Button variant="secondary" disabled={busy} onClick={() => run(() => api.unpayOccurrence(o._id))}>Mark unpaid</Button>}
            <Button variant="ghost" onClick={() => onDone?.({ closeOnly: true })}>Close</Button>
          </div>
        )}

        {view === 'edit' && (
          <div className="mt-4 space-y-3">
            <Input label="Amount" type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Input label="Due date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <div className="flex gap-2">
              <Button disabled={busy} onClick={saveEdit}>Save</Button>
              <Button variant="ghost" onClick={() => setView('main')}>Back</Button>
            </div>
          </div>
        )}

        {view === 'pay' && (
          <div className="mt-4 space-y-3">
            <Input label="Amount" type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Input label="Paid on" type="date" max={todayYmd || undefined} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            <Chips label="Payment mode" options={modes} value={payMode} onChange={setPayMode} />
            {payMode === 'cash' && mode !== 'chain' && (
              <Chips label="Cash taken from" options={[['drawer', 'Drawer'], ['reserve', 'Reserve']]} value={cashSource} onChange={setCashSource} />
            )}
            {api.uploadReceipt && (
              <label className="block text-sm text-gray-700">
                Receipt (optional)
                <input type="file" accept="image/*" className="mt-1 block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              </label>
            )}
            <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex gap-2">
              <Button disabled={busy} loading={busy} onClick={pay}>Confirm payment</Button>
              <Button variant="ghost" onClick={() => setView('main')}>Back</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
