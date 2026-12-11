import { useCallback, useEffect, useState } from 'react';
import { staffApp, staffAppCases, serverError } from '../../../api/staffApp.js';
import { useStaffSession } from '../StaffSessionContext.js';
import NotSwitchedOn from '../NotSwitchedOn.jsx';
import TaskList from '../../../components/ops/TaskList.jsx';
import TaskComposer from '../../../components/ops/TaskComposer.jsx';
import ChecklistBoard from './ChecklistBoard.jsx';
import CaseList from '../../../components/ops/CaseList.jsx';

const todayYmd = () => new Date().toLocaleDateString('en-CA');

/**
 * Team Ops: the day's checklist board, the day's jobs (assign, review, send back) and the decisions inbox, reusing the dashboard's
 * TaskList / TaskComposer / CaseList. Assigning and reviewing are manager work on the server (owner or
 * manager role), so a supervisor gets the same lists with no controls. TaskList gets no `onSubmit`:
 * doing a job is My Ops, and it would otherwise render a file-based photo picker.
 */
export default function TeamOpsPage({ now }) {
  const { me } = useStaffSession();
  const canAct = me.role === 'manager';
  const showDecisions = canAct && me.sections?.opsIncentives === true;
  const [tab, setTab] = useState('checklist');
  const [tasks, setTasks] = useState(null);
  const [staff, setStaff] = useState([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const date = todayYmd();

  const load = useCallback(async () => {
    try { setTasks((await staffApp.team.ops.tasks(date)) || []); setError(''); } catch (err) { setError(serverError(err, 'Could not load jobs')); setTasks([]); }
  }, [date]);
  useEffect(() => { if (me.sections?.ops) load(); }, [me.sections?.ops, load]);
  useEffect(() => {
    if (!me.sections?.ops || !canAct) return;
    staffApp.team.ops.staffNames().then((d) => setStaff(Array.isArray(d) ? d : [])).catch(() => setStaff([]));
  }, [me.sections?.ops, canAct]);

  if (!me.sections?.ops) return <NotSwitchedOn />;

  const act = (id, fn, failure) => async (...args) => {
    setBusyId(id ?? args[0]); setError('');
    try { await fn(...args); await load(); } catch (err) { setError(serverError(err, failure)); } finally { setBusyId(null); }
  };
  const create = act('new', (body) => staffApp.team.ops.createTask(body), 'Could not create that task');
  const review = act(null, (id, body) => staffApp.team.ops.reviewTask(id, body), 'Could not save that review');
  const edit = act(null, (id, body) => staffApp.team.ops.updateTask(id, body), 'Could not save that change');

  return (
    <div className="space-y-4 p-4">
      <div role="tablist" className="flex gap-2">
        {[['checklist', 'Checklist'], ['jobs', 'Jobs'], ...(showDecisions ? [['decisions', 'Decisions']] : [])].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${tab === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{l}</button>
        ))}
      </div>
      {tab === 'checklist' ? <ChecklistBoard now={now} /> : tab === 'jobs' ? (
        <>
          {error && <p role="alert" className="text-red-600">{error}</p>}
          {canAct && <TaskComposer staff={staff} onCreate={create} busy={busyId === 'new'} />}
          {tasks ? (
            <TaskList tasks={tasks} canReview={canAct} onReview={review} onEdit={canAct ? edit : null} people={staff} busyId={busyId} />
          ) : <p className="text-slate-500">Loading…</p>}
        </>
      ) : (
        // No scope: staffAppCases always talks to this outlet's /ops/cases.
        <CaseList api={staffAppCases} canDecide={canAct} canReverse={false} />
      )}
    </div>
  );
}
