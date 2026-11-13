import { useCallback, useEffect, useState } from 'react';
import { staffApp, serverError } from '../../api/staffApp.js';
import { useStaffSession } from './StaffSessionContext.js';
import NotSwitchedOn from './NotSwitchedOn.jsx';

const LEAVE_TYPES = ['casual', 'sick', 'earned', 'other'];
const STAGE_COPY = {
  waiting_manager: 'Waiting for your manager', approving: 'Approved — finishing up', waiting_owner: 'Waiting for the owner',
  approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled',
};
// Local date parts: toISOString() is UTC and names the wrong day for the first hours of an IST morning.
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2';

function LeaveForm({ onDone }) {
  const [f, setF] = useState({ fromYmd: todayYmd(), toYmd: todayYmd(), leaveType: 'casual', reason: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(e) {
    e.preventDefault();
    if (!f.fromYmd || !f.toYmd) { setError('Pick both dates'); return; }
    if (f.toYmd < f.fromYmd) { setError('The last day cannot be before the first day'); return; }
    setBusy(true); setError('');
    try { await staffApp.leave.apply({ ...f, reason: f.reason.trim() }); onDone(); } catch (err) { setError(serverError(err, 'Could not send that — try again')); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={send} className="space-y-3 rounded-xl bg-white p-4 shadow-sm">
      <label className="block text-sm">From<input type="date" aria-label="From" value={f.fromYmd} onChange={(e) => setF({ ...f, fromYmd: e.target.value })} className={field} /></label>
      <label className="block text-sm">To<input type="date" aria-label="To" value={f.toYmd} onChange={(e) => setF({ ...f, toYmd: e.target.value })} className={field} /></label>
      <label className="block text-sm">Type
        <select value={f.leaveType} onChange={(e) => setF({ ...f, leaveType: e.target.value })} className={field}>
          {LEAVE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>
      <label className="block text-sm">Reason<input aria-label="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} className={field} /></label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy} className="w-full rounded-lg bg-slate-900 py-3 text-white disabled:opacity-50">Send request</button>
    </form>
  );
}

function AdvanceForm({ onDone }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(e) {
    e.preventDefault();
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) { setError('Enter an amount above zero'); return; }
    setBusy(true); setError('');
    try { await staffApp.advance.ask({ amount: n, reason: reason.trim() }); onDone(); } catch (err) { setError(serverError(err, 'Could not send that — try again')); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={send} className="space-y-3 rounded-xl bg-white p-4 shadow-sm">
      <label className="block text-sm">Amount<input aria-label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} /></label>
      <label className="block text-sm">Reason<input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy} className="w-full rounded-lg bg-slate-900 py-3 text-white disabled:opacity-50">Send request</button>
    </form>
  );
}

export default function RequestsPage() {
  const { me } = useStaffSession();
  const [form, setForm] = useState(null); // 'leave' | 'advance'
  const [leaves, setLeaves] = useState([]);
  const [advances, setAdvances] = useState([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([staffApp.leave.list(), staffApp.advance.list()]);
      setLeaves(l); setAdvances(a); setError('');
    } catch (err) { setError(serverError(err, 'Could not load your requests')); }
  }, []);
  useEffect(() => { if (me.sections?.hr) load(); }, [me.sections?.hr, load]);

  if (!me.sections?.hr) return <NotSwitchedOn />;
  const done = () => { setForm(null); load(); };
  const cancel = async (fn, id) => { try { await fn(id); load(); } catch (err) { setError(serverError(err, 'Could not cancel')); } };

  return (
    <div className="space-y-4 p-4">
      {form === 'leave' && <LeaveForm onDone={done} />}
      {form === 'advance' && <AdvanceForm onDone={done} />}
      {!form && (
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => setForm('leave')} className="rounded-xl bg-slate-900 py-4 text-white">Ask for leave</button>
          <button type="button" onClick={() => setForm('advance')} className="rounded-xl bg-slate-900 py-4 text-white">Ask for advance</button>
        </div>
      )}
      {form && <button type="button" onClick={() => setForm(null)} className="text-sm text-slate-500">Close</button>}
      {error && <p role="alert" className="text-red-600">{error}</p>}

      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Leave</h2>
      {leaves.length === 0 && <p className="text-slate-600">No leave requests.</p>}
      {leaves.map((l) => (
        <div key={l._id} className="rounded-xl bg-white p-4 text-sm shadow-sm">
          <div className="flex justify-between"><span className="font-medium">{l.fromYmd === l.toYmd ? l.fromYmd : `${l.fromYmd} to ${l.toYmd}`}</span><span className="capitalize text-slate-600">{l.status}</span></div>
          <div className="text-slate-600">{l.leaveType}{l.reason ? ` — ${l.reason}` : ''}</div>
          {l.decisionNote && <div className="text-slate-600">Note: {l.decisionNote}</div>}
          {l.status === 'pending' && <button type="button" onClick={() => cancel(staffApp.leave.cancel, l._id)} className="mt-2 text-slate-700 underline">Cancel request</button>}
        </div>
      ))}

      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Advance</h2>
      {advances.length === 0 && <p className="text-slate-600">No advance requests.</p>}
      {advances.map((a) => (
        <div key={a._id} className="rounded-xl bg-white p-4 text-sm shadow-sm">
          <div className="flex justify-between"><span className="font-medium">₹{Number(a.amount).toLocaleString('en-IN')}</span><span className="text-slate-600">{STAGE_COPY[a.stage] || a.stage}</span></div>
          {a.reason && <div className="text-slate-600">{a.reason}</div>}
          {a.decisionNote && <div className="text-slate-600">Note: {a.decisionNote}</div>}
          {a.stage === 'waiting_manager' && <button type="button" onClick={() => cancel(staffApp.advance.cancel, a._id)} className="mt-2 text-slate-700 underline">Cancel request</button>}
        </div>
      ))}
    </div>
  );
}
