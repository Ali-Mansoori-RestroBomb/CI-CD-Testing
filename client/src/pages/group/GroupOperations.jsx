import { useState, useEffect, useCallback } from 'react';
import { listGroupTasks, createGroupTask, getGroupCompliance, listGroupAwards, createGroupAward, listBranchStaff, reviewGroupTask, updateGroupTask, getGroupMe } from '../../api/group.js';
import ComplianceReport, { TrendArrow } from '../../components/ops/ComplianceReport.jsx';
import TaskList from '../../components/ops/TaskList.jsx';
import PeopleReport from '../../components/ops/PeopleReport.jsx';
import RuleBuilder from '../../components/ops/RuleBuilder.jsx';
import CaseList from '../../components/ops/CaseList.jsx';
import { listOpsCases } from '../../api/opsIncentives.js';

/**
 * Operations across the chain.
 *
 * Read-only over what the outlets produced, plus one write: assigning a job
 * INTO a branch. The task lives in the outlet — nothing operations-shaped is
 * stored at group level, so deleting the group leaves every outlet intact.
 *
 * No `dark:` variants anywhere on this page: the client Tailwind config has no
 * `darkMode` key, so a bare `dark:` fires off the OS theme into a light shell.
 */

const todayYmd = () => new Date().toLocaleDateString('en-CA'); // browser-local

const STATUS_LABEL = {
  open: 'To do',
  submitted: 'Done, to review',
  accepted: 'Accepted',
  flagged: 'Sent back',
};

// "All outlets" in the branch picker (9T-11). Not a real id — the parent fans
// the task out, one create per writable branch, through the same endpoint.
export const ALL_BRANCHES = '__all__';

const ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];

function ClipboardIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="4" width="10" height="13" rx="1.5" />
      <path d="M8 4V3h4v1" />
      <path d="M8 9h4M8 12h4" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3.5L18 16.5H2L10 3.5z" />
      <path d="M10 8.5v3.5" />
      <circle cx="10" cy="14.2" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

function countByStatus(tasks) {
  return tasks.reduce((acc, t) => {
    acc[t.status] = (acc[t.status] || 0) + 1;
    return acc;
  }, {});
}

function BranchCard({ branch, onReview, onEdit, busyId }) {
  // A failed branch and an opted-out branch are DIFFERENT things, and neither
  // is "zero tasks". Showing either as an ordinary empty branch would make a
  // problem outlet look like a compliant one.
  if (branch.error) {
    return (
      <div className="rounded-xl border border-warning-200 bg-warning-50 p-4">
        <p className="font-medium text-gray-900">{branch.name}</p>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-warning-800">
          <WarnIcon /> Could not be read — {branch.error}
        </p>
      </div>
    );
  }

  if (branch.notEnabled) {
    return (
      <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
        <p className="font-medium text-gray-900">{branch.name}</p>
        <p className="mt-1 text-sm text-gray-500">Not using Operations yet.</p>
      </div>
    );
  }

  const counts = countByStatus(branch.tasks);
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium text-gray-900">{branch.name}</p>
        <span className="text-xs text-gray-500">{branch.tasks.length} task{branch.tasks.length === 1 ? '' : 's'}</span>
      </div>

      {branch.tasks.length ? (
        <>
          <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-gray-500">
            {Object.entries(counts).map(([status, n]) => (
              <span key={status}>{STATUS_LABEL[status] || status}: {n}</span>
            ))}
          </p>
          {/*
            The SAME TaskList the outlet's own Tasks tab renders — full card,
            photos, flag reason, and the History disclosure. A summary line of
            titles let a COO create work and then never look at what came back,
            which is the half of the loop the feature exists for.

            `onSubmit` is a no-op: handing work IN is the outlet's job, and a
            COO pressing Mark done on somebody else's behalf would put a name
            on the record that did not do it. TaskList only shows that control
            for open/flagged tasks, and head office has no business there.
          */}
          <div className="mt-3">
            <TaskList
              tasks={branch.tasks}
              canReview
              onSubmit={() => {}}
              onReview={(taskId, body) => onReview(taskId, body)}
              onEdit={onEdit}
              people={branch.staff || []}
              busyId={busyId}
            />
          </div>
        </>
      ) : (
        <p className="mt-1 text-sm text-gray-500">Nothing due.</p>
      )}
    </div>
  );
}

function Composer({ branches, onCreate, busy }) {
  const [open, setOpen] = useState(false);
  const [restaurantId, setRestaurantId] = useState('');
  // People are per-branch, so the list can only be fetched once a branch is
  // chosen. `who` therefore resets whenever the branch changes — carrying a
  // staffId across branches would name somebody who does not work there.
  const [staff, setStaff] = useState([]);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [who, setWho] = useState('');
  const [dueYmd, setDueYmd] = useState(todayYmd);
  const [proof, setProof] = useState('photo');
  const [error, setError] = useState('');

  const isAll = restaurantId === ALL_BRANCHES;

  useEffect(() => {
    // A person belongs to ONE outlet, so "All outlets" can only name a role.
    if (!restaurantId || restaurantId === ALL_BRANCHES) { setStaff([]); setWho(''); return; }
    setWho('');                        // never carry a person across branches
    listBranchStaff(restaurantId)
      .then((d) => setStaff(d?.staff || []))
      .catch(() => setStaff([]));      // roles still work if the list fails
  }, [restaurantId]);

  const submit = () => {
    if (!restaurantId) return setError('Choose which branch this is for.');
    if (!title.trim()) return setError('Give this task a title.');
    if (!who) return setError('Choose who this is for.');
    const [kind, value] = who.split(':');
    setError('');
    const body = {
      title: title.trim(), details: details.trim(),
      assignee: kind === 'staff' ? { kind: 'staff', staffId: value } : { kind: 'role', role: value },
      dueYmd, proof,
    };
    onCreate(isAll
      ? { ...body, restaurantIds: branches.map((b) => b.restaurantId) }
      : { ...body, restaurantId });
    setTitle(''); setDetails(''); setOpen(false);
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white">
        New task
      </button>
    );
  }

  return (
    <div className="mb-4 space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div>
        <label htmlFor="gt-branch" className="block text-sm font-medium text-gray-700">Which branch?</label>
        <select id="gt-branch" value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
          <option value="">Choose a branch</option>
          {branches.length > 1 ? <option value={ALL_BRANCHES}>All outlets ({branches.length})</option> : null}
          {branches.map((b) => <option key={b.restaurantId} value={b.restaurantId}>{b.name}</option>)}
        </select>
        <p className="mt-1 text-xs text-gray-500">
          {isAll
            ? 'One task is created inside each outlet, and each outlet\'s staff are told.'
            : 'The task is created inside that outlet, and its staff are told.'}
        </p>
      </div>

      <div>
        <label htmlFor="gt-title" className="block text-sm font-medium text-gray-700">What needs doing?</label>
        <input id="gt-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
      </div>

      <div>
        <label htmlFor="gt-details" className="block text-sm font-medium text-gray-700">Any detail (optional)</label>
        <textarea id="gt-details" rows={2} value={details} onChange={(e) => setDetails(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
      </div>

      <div className="flex gap-3">
        <div className="flex-1">
          <label htmlFor="gt-role" className="block text-sm font-medium text-gray-700">Who?</label>
          <select id="gt-role" value={who} onChange={(e) => setWho(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
            <option value="">Choose a person or role</option>
            {staff.length ? (
              <optgroup label="People">
                {staff.map((p) => <option key={p._id} value={`staff:${p._id}`}>{p.name || '(unnamed)'}</option>)}
              </optgroup>
            ) : null}
            <optgroup label="Roles">
              {ROLES.map((r) => <option key={r} value={`role:${r}`}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>)}
            </optgroup>
          </select>
          <p className="mt-1 text-xs text-gray-500">
            {isAll
              ? 'To name a person, choose one branch.'
              : restaurantId
              ? 'A role reaches everyone who holds it. A person is told directly, and only them.'
              : 'Choose a branch first to name one of its people.'}
          </p>
        </div>
        <div className="flex-1">
          <label htmlFor="gt-due" className="block text-sm font-medium text-gray-700">Due</label>
          <input id="gt-due" type="date" value={dueYmd} onChange={(e) => setDueYmd(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        </div>
      </div>

      <div>
        <label htmlFor="gt-proof" className="block text-sm font-medium text-gray-700">Proof</label>
        <select id="gt-proof" value={proof} onChange={(e) => setProof(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
          <option value="photo">A photo</option>
          <option value="note">A written note</option>
          <option value="none">Just a tick</option>
        </select>
        <p className="mt-1 text-xs text-gray-500">A photo is what makes this checkable from head office.</p>
      </div>

      {error ? <p role="alert" className="text-sm text-danger-600">{error}</p> : null}

      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={submit} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          Assign it
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-semibold text-gray-700">
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * One branch's line in the ranking.
 *
 * A branch that failed to load and a branch that has not turned Operations on
 * are rendered as their own thing — never as 0%. Showing either as a score
 * would put a branch doing nothing wrong at the bottom of the COO's list.
 */
function ComplianceRow({ branch, onOpen }) {
  if (branch.error || branch.notEnabled) {
    return (
      <li
        data-testid={`branch-unscored-${branch.restaurantId}`}
        className="flex items-center justify-between gap-3 border-t border-gray-100 py-3 text-sm"
      >
        <span className="font-medium text-gray-800">{branch.name}</span>
        <span className="text-xs text-gray-500">
          {branch.error ? `Could not be read — ${branch.error}` : 'Not using Operations yet'}
        </span>
      </li>
    );
  }

  const rate = branch.totals?.rate;
  return (
    <li data-testid="branch-rate" className="border-t border-gray-100 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <button
          type="button"
          onClick={() => onOpen(branch)}
          className="min-w-0 truncate text-sm font-medium text-primary-700 underline"
        >
          Open {branch.name}
        </button>
        <span className="flex shrink-0 items-baseline gap-2 text-sm text-gray-700">
          <TrendArrow direction={branch.totals?.trendDirection} />
          {typeof rate === 'number' ? `${rate}%` : 'No work was due'}
          {/* The denominator, always — an 8-item branch and a 200-item branch
              are not comparable on rate alone. */}
          <span className="ml-2 text-xs text-gray-400">
            {branch.totals?.done ?? 0} of {branch.totals?.owed ?? 0}
          </span>
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100">
        <div className="h-full rounded-full bg-primary-500" style={{ width: `${typeof rate === 'number' ? rate : 0}%` }} />
      </div>
      {branch.totals?.neverFired ? (
        <p className="mt-1 text-xs text-warning-800">{branch.totals.neverFired} never fired, not counted</p>
      ) : null}
    </li>
  );
}

function Compliance({ data, error, onOpen, open, onBack, awards, onAward }) {
  if (error) return <p role="alert" className="rounded-lg bg-danger-50 px-4 py-3 text-sm text-danger-700">{error}</p>;
  if (!data) return null;

  if (open) {
    return (
      <div>
        <button type="button" onClick={onBack} className="mb-3 text-sm text-primary-700 underline">
          Back to all branches
        </button>
        <h2 className="mb-3 text-lg font-semibold text-gray-900">{open.name}</h2>
        {/* The SAME component the outlet's own Report tab renders. One
            aggregation, one presentation — they cannot drift apart. */}
        <ComplianceReport
          report={open.report}
          awards={awards.filter((a) => String(a.restaurantId) === String(open.restaurantId))}
          onAward={(body) => onAward({ ...body, restaurantId: open.restaurantId })}
        />
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div data-testid="chain-rate" className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-gray-900">Branches by completion</h2>
        <span className="text-sm text-gray-700">
          {typeof data.chainRate === 'number' ? `${data.chainRate}%` : '—'}
          <span className="ml-2 text-xs text-gray-400">
            across {data.scoredCount} of {data.branches.length}
          </span>
        </span>
      </div>
      <p className="mt-0.5 text-xs text-gray-500">
        Branches that could not be read, or are not using Operations, are excluded from the average.
      </p>
      <ul className="mt-2">
        {data.branches.map((b) => <ComplianceRow key={b.restaurantId} branch={b} onOpen={onOpen} />)}
      </ul>
    </div>
  );
}

export default function GroupOperations() {
  const [date, setDate] = useState(todayYmd);
  const [data, setData] = useState(null);
  const [writable, setWritable] = useState([]);
  const [allBranches, setAllBranches] = useState([]);
  // Rules and decisions are written only with the full `operations` grant (or as chain owner); otherwise read-only.
  const [canWriteOps, setCanWriteOps] = useState(false);
  const [pendingCases, setPendingCases] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('tasks');
  const [compliance, setCompliance] = useState(null);
  // Compliance has its OWN range. The date picker above it belongs to Tasks,
  // which is a single day; reusing it collapsed a 30-day report into one day.
  const [cFrom, setCFrom] = useState('');
  const [cTo, setCTo] = useState('');
  const [complianceError, setComplianceError] = useState('');
  const [openBranch, setOpenBranch] = useState(null);
  const [awards, setAwards] = useState([]);
  const [busyTaskId, setBusyTaskId] = useState(null);

  const load = useCallback(() => {
    setError('');
    listGroupTasks(date)
      .then(setData)
      .catch((err) => {
        setData(null);
        setError(err?.response?.data?.error || 'Could not load operations.');
      });
  }, [date]);

  useEffect(() => { load(); }, [load]);

  // Loaded only when the tab is opened: this is a 30-day aggregation across
  // every branch, and it has no business running on the Tasks screen.
  useEffect(() => {
    if (tab !== 'compliance') return;
    setComplianceError('');
    getGroupCompliance(cFrom, cTo)
      .then((d) => {
        setCompliance(d);
        // The server owns the default window; adopt it so the inputs show the
        // range the numbers are actually over.
        if (!cFrom && d?.from) setCFrom(d.from);
        if (!cTo && d?.to) setCTo(d.to);
      })
      .catch((err) => {
        setCompliance(null);
        setComplianceError(err?.response?.data?.error || 'Could not load compliance.');
      });
    listGroupAwards(cFrom, cTo)
      .then((d) => setAwards((d?.branches || []).flatMap((b) => b.awards || [])))
      .catch(() => setAwards([]));
  }, [tab, cFrom, cTo]);

  const handleEditTask = (taskId, body) => {
    setBusyTaskId(taskId);
    setError('');
    updateGroupTask(taskId, body)
      .then(load)
      .catch((err) => setError(err?.response?.data?.error || 'Could not save that change.'))
      .finally(() => setBusyTaskId(null));
  };

  const handleReviewTask = (taskId, body) => {
    setBusyTaskId(taskId);
    setError('');
    reviewGroupTask(taskId, body)
      .then(load)
      .catch((err) => setError(err?.response?.data?.error || 'Could not save that review.'))
      .finally(() => setBusyTaskId(null));
  };

  const handleAward = ({ restaurantId, staffId, reason }) => {
    createGroupAward({ restaurantId, staffId, reason, periodFrom: cFrom, periodTo: cTo })
      .then(() => listGroupAwards(cFrom, cTo))
      .then((d) => setAwards((d?.branches || []).flatMap((b) => b.awards || [])))
      .catch((err) => setComplianceError(err?.response?.data?.error || 'Could not record that award.'));
  };

  useEffect(() => {
    getGroupMe()
      .then((me) => {
        setAllBranches(me?.branches || []);
        setWritable((me?.branches || []).filter((b) => b.access !== 'view'));
        setCanWriteOps(me?.tier === 'owner' || (me?.member?.permissions || []).includes('operations'));
      })
      .catch(() => { setWritable([]); setAllBranches([]); setCanWriteOps(false); });
  }, []);

  // The Decisions badge is the COO's alert, so it is read on arrival, not when the tab is opened.
  useEffect(() => {
    listOpsCases({}, { status: 'pending' })
      .then((d) => setPendingCases(typeof d?.pendingCount === 'number' ? d.pendingCount : 0))
      .catch(() => setPendingCases(0));
  }, []);

  const handleCreate = (body) => {
    setBusy(true);
    setError('');
    if (Array.isArray(body.restaurantIds)) {
      // "All outlets": one create per branch through the SAME endpoint, so each
      // write is checked against its own branch (access, Operations switched
      // on) exactly as a single one is. One refusal must not hide the others.
      const { restaurantIds, ...rest } = body;
      const nameOf = (rid) => writable.find((b) => b.restaurantId === rid)?.name || 'A branch';
      Promise.allSettled(restaurantIds.map((restaurantId) => createGroupTask({ ...rest, restaurantId })))
        .then((results) => {
          const failed = results
            .map((r, i) => (r.status === 'rejected'
              ? `${nameOf(restaurantIds[i])} (${r.reason?.response?.data?.error || 'could not create'})`
              : null))
            .filter(Boolean);
          // load() clears the page error first, so it runs BEFORE the message.
          load();
          if (failed.length) {
            setError(`Assigned to ${results.length - failed.length} of ${results.length} outlets. Not assigned: ${failed.join('; ')}`);
          }
        })
        .finally(() => setBusy(false));
      return;
    }
    createGroupTask(body)
      .then(load)
      .catch((err) => setError(err?.response?.data?.error || 'Could not create that task.'))
      .finally(() => setBusy(false));
  };

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Operations</h1>
          <p className="text-sm text-gray-500">Work assigned into your branches, and what came back.</p>
        </div>
        <div className={`flex items-center gap-2 ${['compliance', 'people', 'rules', 'decisions'].includes(tab) ? 'hidden' : ''}`}>
          <label htmlFor="gt-date" className="text-sm font-medium text-gray-700">Date</label>
          <input
            id="gt-date" type="date" value={date} onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('tasks')}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            tab === 'tasks' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          Tasks
        </button>
        <button
          type="button"
          onClick={() => { setTab('compliance'); setOpenBranch(null); }}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            tab === 'compliance' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          Compliance
        </button>
        <button
          type="button"
          onClick={() => setTab('people')}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            tab === 'people' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          People
        </button>
        <button
          type="button"
          onClick={() => setTab('rules')}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            tab === 'rules' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          Rules
        </button>
        <button
          type="button"
          onClick={() => setTab('decisions')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
            tab === 'decisions' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          Decisions
          {pendingCases > 0 && (
            <span data-testid="decisions-badge" aria-label={`${pendingCases} waiting`} className="rounded-full bg-warning-500 px-2 py-0.5 text-xs font-bold text-white">
              {pendingCases}
            </span>
          )}
        </button>
      </div>

      {tab === 'people' ? (
        <PeopleReport scope={{}} branches={allBranches} />
      ) : tab === 'rules' ? (
        <RuleBuilder scope={{}} canWrite={canWriteOps} branches={allBranches} />
      ) : tab === 'decisions' ? (
        <CaseList scope={{}} canReverse={canWriteOps} canDecide={canWriteOps} branches={allBranches} onCount={setPendingCases} />
      ) : tab === 'compliance' ? (
        <>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <label htmlFor="gc-from" className="text-sm font-medium text-gray-700">From</label>
          <input
            id="gc-from" type="date" value={cFrom} onChange={(e) => setCFrom(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          <label htmlFor="gc-to" className="text-sm font-medium text-gray-700">To</label>
          <input
            id="gc-to" type="date" value={cTo} onChange={(e) => setCTo(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
        <Compliance
          data={compliance}
          error={complianceError}
          open={openBranch}
          onOpen={setOpenBranch}
          onBack={() => setOpenBranch(null)}
          awards={awards}
          onAward={handleAward}
        />
        </>
      ) : (
      <>
      {error ? <p role="alert" className="mb-4 rounded-lg bg-danger-50 px-4 py-3 text-sm text-danger-700">{error}</p> : null}

      <div className="mb-4">
        <Composer branches={writable} onCreate={handleCreate} busy={busy} />
      </div>

      {data ? (
        <>
          <p className="mb-3 text-sm text-gray-500">
            {data.totalTasks} task{data.totalTasks === 1 ? '' : 's'} across {data.branches.length} branch{data.branches.length === 1 ? '' : 'es'}
          </p>
          <div className="grid gap-3">
            {data.branches.map((b) => (
              <BranchCard key={b.restaurantId} branch={b} onReview={handleReviewTask} onEdit={handleEditTask} busyId={busyTaskId} />
            ))}
          </div>
        </>
      ) : null}
      </>
      )}
    </div>
  );
}
