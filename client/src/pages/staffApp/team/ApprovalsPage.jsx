import { useCallback, useEffect, useState } from 'react';
import { staffApp, serverError } from '../../../api/staffApp.js';
import { useStaffSession } from '../StaffSessionContext.js';
import NotSwitchedOn from '../NotSwitchedOn.jsx';

const btn = 'rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50';
const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2';

/** Approve / Reject controls shared by both queues. `paidChoice` makes Approve ask Paid or Unpaid first (leave). */
function Decide({ busy, onApprove, onReject, approveLabel = 'Approve', paidChoice = false }) {
  const [mode, setMode] = useState(null); // null | 'choose' | 'reject'
  const [note, setNote] = useState('');
  if (mode === 'choose') {
    return (
      <div className="mt-3 space-y-2">
        <p className="text-sm text-slate-700">Is this leave paid?</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} onClick={() => onApprove(true)} className={`${btn} bg-slate-900 text-white`}>Paid leave</button>
          <button type="button" disabled={busy} onClick={() => onApprove(false)} className={`${btn} bg-slate-900 text-white`}>Unpaid leave</button>
        </div>
        <button type="button" onClick={() => setMode(null)} className="text-sm text-slate-500">Back</button>
      </div>
    );
  }
  if (mode === 'reject') {
    return (
      <div className="mt-3 space-y-2">
        <label className="block text-sm">Note<input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={field} /></label>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => onReject(note.trim())} className={`${btn} bg-red-600 text-white`}>Send rejection</button>
          <button type="button" onClick={() => setMode(null)} className="text-sm text-slate-500">Back</button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 flex gap-2">
      <button type="button" disabled={busy} onClick={() => (paidChoice ? setMode('choose') : onApprove())} className={`${btn} bg-slate-900 text-white`}>{approveLabel}</button>
      <button type="button" disabled={busy} onClick={() => setMode('reject')} className={`${btn} bg-slate-100 text-slate-700`}>Reject</button>
    </div>
  );
}

const ymds = (l) => l.join(', ');

function LeaveCard({ r, me, canDecide, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notes, setNotes] = useState([]);
  const own = String(r.staffId) === String(me.id);

  async function run(fn, after) {
    setBusy(true); setError('');
    try { after(await fn()); } catch (err) { setError(serverError(err, 'Could not save that — try again')); } finally { setBusy(false); }
  }
  const approve = (paid) => run(() => staffApp.team.leave.approve(r._id, paid), (res) => {
    const n = [];
    if (res?.skippedYmds?.length) n.push(`Already marked, left as they were: ${ymds(res.skippedYmds)}`);
    if (res?.lockedSkippedYmds?.length) n.push(`Register closed, not changed: ${ymds(res.lockedSkippedYmds)}`);
    setNotes(n);
    onChange({ ...r, status: 'approved' });
  });
  const reject = (note) => run(() => staffApp.team.leave.reject(r._id, note), () => onChange({ ...r, status: 'rejected', decisionNote: note }));

  return (
    <li className="rounded-xl bg-white p-4 text-sm shadow-sm">
      <div className="flex justify-between gap-2">
        <span className="font-medium text-slate-900">{r.name}</span>
        <span className="capitalize text-slate-600">{r.status}</span>
      </div>
      <div className="text-slate-700">{r.fromYmd === r.toYmd ? r.fromYmd : `${r.fromYmd} to ${r.toYmd}`} · {r.leaveType}</div>
      {r.reason && <div className="text-slate-600">{r.reason}</div>}
      {notes.map((n) => <p key={n} className="mt-1 text-amber-800">{n}</p>)}
      {error && <p role="alert" className="mt-2 text-red-600">{error}</p>}
      {r.status === 'pending' && canDecide && !own && <Decide busy={busy} paidChoice onApprove={approve} onReject={reject} />}
      {r.status === 'pending' && own && <p className="mt-2 text-slate-500">Someone else has to decide your own request</p>}
    </li>
  );
}

const ADV_STAGE = { waiting_manager: 'Waiting for a manager', approving: 'Approved — finishing up', waiting_owner: 'Waiting for owner', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

function AdvanceCard({ r, me, canDecide, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const own = String(r.staffId) === String(me.id);

  async function run(fn, after) {
    setBusy(true); setError('');
    try { after(await fn()); } catch (err) { setError(serverError(err, 'Could not save that — try again')); } finally { setBusy(false); }
  }
  const approve = () => run(() => staffApp.team.advance.approve(r._id), (res) => onChange({ ...r, ...res, stage: res?.stage || 'waiting_owner' }));
  const reject = (note) => run(() => staffApp.team.advance.reject(r._id, note), () => onChange({ ...r, stage: 'rejected', decisionNote: note }));

  return (
    <li className="rounded-xl bg-white p-4 text-sm shadow-sm">
      <div className="flex justify-between gap-2">
        <span className="font-medium text-slate-900">{r.name}</span>
        <span className="font-medium">₹{Number(r.amount).toLocaleString('en-IN')}</span>
      </div>
      {r.reason && <div className="text-slate-600">{r.reason}</div>}
      <div className="mt-1 text-slate-700">{ADV_STAGE[r.stage] || r.stage}</div>
      {error && <p role="alert" className="mt-2 text-red-600">{error}</p>}
      {r.stage === 'waiting_manager' && canDecide && !own && <Decide busy={busy} onApprove={approve} onReject={reject} />}
      {r.stage === 'approving' && canDecide && !own && (
        <button type="button" disabled={busy} onClick={approve} className={`${btn} mt-3 bg-slate-900 text-white`}>Retry</button>
      )}
      {own && r.stage === 'waiting_manager' && <p className="mt-2 text-slate-500">Someone else has to decide your own request</p>}
    </li>
  );
}

/**
 * Leave and advance queue. Only role `manager` decides (the server refuses anyone else); a supervisor
 * sees the same queue with no buttons. A decided card stays on screen with its outcome until the next
 * refresh, so "Waiting for owner" and the skipped-dates notes are actually seen.
 */
export default function ApprovalsPage() {
  const { me } = useStaffSession();
  const canDecide = me.role === 'manager';
  const [leaves, setLeaves] = useState(null);
  const [advances, setAdvances] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([staffApp.team.leave.list('pending'), staffApp.team.advance.list('pending')]);
      setLeaves(l); setAdvances(a); setError('');
    } catch (err) { setError(serverError(err, 'Could not load requests')); }
  }, []);
  useEffect(() => { if (me.sections?.hr) load(); }, [me.sections?.hr, load]);

  if (!me.sections?.hr) return <NotSwitchedOn />;
  if (!leaves || !advances) return <p className="p-6 text-slate-500">{error || 'Loading…'}</p>;
  const swap = (set) => (row) => set((rows) => rows.map((x) => (x._id === row._id ? row : x)));

  return (
    <div className="space-y-4 p-4">
      {!canDecide && <p className="text-sm text-slate-600">A manager decides these. You can see the queue.</p>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Leave</h2>
      {leaves.length === 0 && <p className="text-slate-600">Nothing waiting.</p>}
      <ul className="space-y-2">{leaves.map((r) => <LeaveCard key={r._id} r={r} me={me} canDecide={canDecide} onChange={swap(setLeaves)} />)}</ul>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Advance</h2>
      {advances.length === 0 && <p className="text-slate-600">Nothing waiting.</p>}
      <ul className="space-y-2">{advances.map((r) => <AdvanceCard key={r._id} r={r} me={me} canDecide={canDecide} onChange={swap(setAdvances)} />)}</ul>
      <button type="button" onClick={load} className="text-sm text-slate-500 underline">Refresh</button>
    </div>
  );
}
