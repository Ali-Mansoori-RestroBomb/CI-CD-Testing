import { useCallback, useEffect, useState } from 'react';
import {
  listLeaveRequests,
  approveLeaveRequest,
  rejectLeaveRequest,
  listAdvanceRequests,
  approveAdvanceRequest,
  rejectAdvanceRequest,
} from '../../../api/hr.js';
import { useAuthStore } from '../../../store/authStore.js';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import EmptyState from '../../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../../components/ui/Skeleton.jsx';

// Leave and advance requests raised in the staff app, decided from the dashboard.
// The app's own Approvals screen (staffApp/team/ApprovalsPage.jsx) is for a
// manager on a phone; this is the owner's way in, for an outlet with no manager,
// and it talks to the /hr/* endpoints that share its services.
//
// Same rules as there: a card the person raised themselves carries no buttons
// (the server refuses it too); an advance whose approval did not finish
// ("approving") offers Retry, which is the same approve call; a decided card
// stays on screen with its outcome until the next refresh so "Waiting for owner"
// and the skipped-dates notes are actually read. An owner's advance approval is
// final; a manager's goes on to the owner (Adjustments).

const errText = (err, fallback) => err?.response?.data?.error || fallback;
const ymds = (l) => l.join(', ');

const ADV_STAGE = {
  waiting_manager: ['Waiting for a decision', 'warning'],
  approving: ['Approved, not finished', 'warning'],
  waiting_owner: ['Waiting for owner', 'info'],
  approved: ['Approved', 'success'],
  rejected: ['Rejected', 'danger'],
  cancelled: ['Cancelled', 'neutral'],
};
const LEAVE_STATUS = {
  pending: ['Waiting', 'warning'],
  approved: ['Approved', 'success'],
  rejected: ['Rejected', 'danger'],
  cancelled: ['Cancelled', 'neutral'],
};

/** Approve / Reject controls. `paidChoice` makes Approve ask Paid or Unpaid first (leave). */
function Decide({ busy, onApprove, onReject, paidChoice = false }) {
  const [mode, setMode] = useState(null); // null | 'choose' | 'reject'
  const [note, setNote] = useState('');
  if (mode === 'choose') {
    return (
      <div className="mt-3 space-y-2">
        <p className="text-sm text-gray-700">Is this leave paid?</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => onApprove(true)}>Paid leave</Button>
          <Button size="sm" disabled={busy} onClick={() => onApprove(false)}>Unpaid leave</Button>
          <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Back</Button>
        </div>
      </div>
    );
  }
  if (mode === 'reject') {
    return (
      <div className="mt-3 space-y-2">
        <label className="block text-sm text-gray-700">
          Note
          <input
            aria-label="Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </label>
        <div className="flex gap-2">
          <Button size="sm" className="!bg-red-600 hover:!bg-red-700" disabled={busy} onClick={() => onReject(note.trim())}>Send rejection</Button>
          <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Back</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 flex gap-2">
      <Button size="sm" disabled={busy} onClick={() => (paidChoice ? setMode('choose') : onApprove())}>Approve</Button>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => setMode('reject')}>Reject</Button>
    </div>
  );
}

function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn, after) => {
    setBusy(true); setError('');
    try { after(await fn()); } catch (err) { setError(errText(err, 'Could not save that. Try again.')); } finally { setBusy(false); }
  };
  return { busy, error, run };
}

function LeaveCard({ rid, r, meId, onChange }) {
  const { busy, error, run } = useRun();
  const [notes, setNotes] = useState([]);
  const own = String(r.staffId) === String(meId);
  const [label, variant] = LEAVE_STATUS[r.status] || [r.status, 'neutral'];

  const approve = (paid) => run(() => approveLeaveRequest(rid, r._id, paid), (res) => {
    const n = [];
    if (res?.skippedYmds?.length) n.push(`Already marked, left as they were: ${ymds(res.skippedYmds)}`);
    if (res?.lockedSkippedYmds?.length) n.push(`Register closed, not changed: ${ymds(res.lockedSkippedYmds)}`);
    setNotes(n);
    onChange({ ...r, status: 'approved' });
  });
  const reject = (note) => run(() => rejectLeaveRequest(rid, r._id, note), () => onChange({ ...r, status: 'rejected', decisionNote: note }));

  return (
    <li>
      <Card className="text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-gray-900">{r.name}</span>
          <Badge variant={variant}>{label}</Badge>
        </div>
        <div className="text-gray-700">
          {r.fromYmd === r.toYmd ? r.fromYmd : `${r.fromYmd} to ${r.toYmd}`} · <span className="capitalize">{r.leaveType}</span>
        </div>
        {r.reason && <div className="text-gray-600">{r.reason}</div>}
        {notes.map((n) => <p key={n} className="mt-1 text-amber-800">{n}</p>)}
        {error && <Alert variant="error" className="mt-2 !py-1.5 !text-xs">{error}</Alert>}
        {r.status === 'pending' && !own && <Decide busy={busy} paidChoice onApprove={approve} onReject={reject} />}
        {r.status === 'pending' && own && <p className="mt-2 text-gray-500">Someone else has to decide your own request.</p>}
      </Card>
    </li>
  );
}

function AdvanceCard({ rid, r, meId, onChange }) {
  const { busy, error, run } = useRun();
  const own = String(r.staffId) === String(meId);
  const [label, variant] = ADV_STAGE[r.stage] || [r.stage, 'neutral'];

  const approve = () => run(() => approveAdvanceRequest(rid, r._id), (res) => onChange({ ...r, ...res, stage: res?.stage || 'waiting_owner' }));
  const reject = (note) => run(() => rejectAdvanceRequest(rid, r._id, note), () => onChange({ ...r, stage: 'rejected', decisionNote: note }));

  return (
    <li>
      <Card className="text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-gray-900">{r.name}</span>
          <span className="font-medium">₹{Number(r.amount).toLocaleString('en-IN')}</span>
        </div>
        {r.reason && <div className="text-gray-600">{r.reason}</div>}
        <div className="mt-1"><Badge variant={variant}>{label}</Badge></div>
        {error && <Alert variant="error" className="mt-2 !py-1.5 !text-xs">{error}</Alert>}
        {r.stage === 'waiting_manager' && !own && <Decide busy={busy} onApprove={approve} onReject={reject} />}
        {r.stage === 'approving' && !own && (
          <Button size="sm" className="mt-3" disabled={busy} onClick={approve}>Retry</Button>
        )}
        {own && (r.stage === 'waiting_manager' || r.stage === 'approving') && (
          <p className="mt-2 text-gray-500">Someone else has to decide your own request.</p>
        )}
      </Card>
    </li>
  );
}

export default function RequestsPage() {
  const user = useAuthStore((s) => s.user);
  const rid = user?.restaurantId;
  const [leaves, setLeaves] = useState(null);
  const [advances, setAdvances] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!rid) return;
    try {
      const [l, a] = await Promise.all([listLeaveRequests(rid, 'pending'), listAdvanceRequests(rid, 'pending')]);
      setLeaves(l); setAdvances(a); setError('');
    } catch (err) { setError(errText(err, 'Could not load requests')); }
  }, [rid]);
  useEffect(() => { load(); }, [load]);

  const swap = (set) => (row) => set((rows) => rows.map((x) => (x._id === row._id ? row : x)));

  return (
    <div>
      <PageHeader
        title="Requests"
        description="Leave and advance requests from the staff app. A manager can decide these in the app; decide here when the outlet has no manager."
        actions={<Button variant="secondary" onClick={load}>Refresh</Button>}
      />
      {error && <Alert variant="error" className="mb-5">{error}</Alert>}
      {!leaves || !advances ? (
        error ? null : <SkeletonCard />
      ) : (
        <div className="space-y-8">
          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">Leave</h2>
            {leaves.length === 0 ? (
              <EmptyState title="No leave requests waiting" />
            ) : (
              <ul className="space-y-3">
                {leaves.map((r) => <LeaveCard key={r._id} rid={rid} r={r} meId={user?.id} onChange={swap(setLeaves)} />)}
              </ul>
            )}
          </section>
          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">Advances</h2>
            {advances.length === 0 ? (
              <EmptyState title="No advance requests waiting" />
            ) : (
              <ul className="space-y-3">
                {advances.map((r) => <AdvanceCard key={r._id} rid={rid} r={r} meId={user?.id} onChange={swap(setAdvances)} />)}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
