import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { listOpsProcesses, createOpsProcess, updateOpsProcess, deleteOpsProcess } from '../../api/ops.js';
import { listStaffNames } from '../../api/staff.js';
import Card from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import Alert from '../ui/Alert.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import { SkeletonCard } from '../ui/Skeleton.jsx';
import { IconClipboardList } from '../icons/index.jsx';
import RecurrenceEditor from './RecurrenceEditor.jsx';

/**
 * The process builder — owner/manager sets up the daily checklist here; the
 * Ops "Today" tab (OpsPage.jsx) is where staff tick it off. The server
 * already enforces owner/manager on every write route (opsProcess.controller.js's
 * `ownsRestaurant` + the route-level role gate) — this component doesn't
 * re-check the caller's role, it is simply never offered to anyone else
 * (OpsPage.jsx only renders the Build tab for owner/manager).
 *
 * THE LANDMINE (task-8 brief): `updateProcess` on the server does
 * `if (Array.isArray(tasks)) doc.tasks = tasks` — a WHOLESALE replace. Any
 * field this component does not send back on an existing task is lost, and
 * losing `_id` is the expensive one: Mongoose mints a new one, and every
 * `OpsRun` entry recorded against the old id (today's already-materialised
 * run) is orphaned — it can no longer be ticked, and `getToday`'s
 * `liveTasks.get(String(e.taskId))` fallback misses it. So `taskToPayload`
 * below round-trips `_id` for every task that has one, and rounds-trips
 * `order` too (left out, it silently resets to 0 on the server's schema
 * default) — never trusts an index recomputed at save time as a substitute
 * for the value the task actually carried.
 *
 * Deletion is a soft `_removed` flag, filtered out of both the rendered rows
 * and the save payload — never an immediate splice out of local state. A
 * splice-on-click design would make "send only tasks that are still in the
 * array" and "send only tasks that have an `_id`" behave identically once a
 * task is gone, which would make the very case this landmine is about
 * (a removed row silently coming back because a save path filtered by `_id`
 * instead of by "still present") impossible to exercise. Keeping the removed
 * task in state until Save is what lets that regression actually be caught —
 * see task-8-report.md.
 */

const ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];
const ROLE_LABEL = {
  manager: 'Manager', supervisor: 'Supervisor', kitchen: 'Kitchen', cashier: 'Cashier',
  captain: 'Captain', accountant: 'Accountant', custom: 'Custom',
};

const PHASES = [
  { value: 'opening', label: 'Opening' },
  { value: 'during', label: 'During the day' },
  { value: 'closing', label: 'Closing' },
];

const PROOFS = [
  { value: 'none', label: 'No proof needed' },
  { value: 'note', label: 'Note' },
  { value: 'photo', label: 'Photo' },
];

// Mirrors OpsProcess.js's AUTO_SOURCES on the server — the five signals the
// system genuinely knows about (deliberately not importable here: this is a
// client bundle, that file lives in the server package).
const AUTO_SOURCES = [
  { value: 'stock_submitted', label: 'Stock submitted' },
  { value: 'waste_logged', label: 'Waste logged' },
  { value: 'expense_recorded', label: 'Expense recorded' },
  { value: 'day_closed', label: 'Day closed' },
  { value: 'aggregator_live', label: 'Aggregator order received' },
];

let localCounter = 0;
function genLocalKey() {
  localCounter += 1;
  return `local_${Date.now()}_${localCounter}`;
}

/** A stable React key per task, `_id` when the server already minted one. */
function keyTask(task) {
  return { ...task, _key: task._id ? String(task._id) : task._key || genLocalKey() };
}

function hydrateProcess(p) {
  return { ...p, tasks: Array.isArray(p.tasks) ? p.tasks.map(keyTask) : [] };
}

function assigneeValue(assignee) {
  if (assignee?.kind === 'staff' && assignee.staffId) return `staff:${assignee.staffId}`;
  return `role:${assignee?.role || 'manager'}`;
}

function assigneeFromValue(v) {
  if (v.startsWith('staff:')) return { kind: 'staff', staffId: v.slice(6) };
  return { kind: 'role', role: v.slice(5) };
}

/** Outgoing shape for one task. `_id` and `order` are the two fields that are
 *  silently lost if they are not sent back explicitly — see the module
 *  docblock. `autoSource` is only included when actually set: sending
 *  `autoSource: undefined` is fine over JSON (it just vanishes), but leaving
 *  it out entirely here keeps this function honest about only ever adding
 *  fields the schema recognises. */
function taskToPayload(t, i) {
  const out = {
    label: t.label,
    phase: t.phase,
    order: t.order ?? i,
    assignee: t.assignee,
    proof: t.proof,
    recurrence: t.recurrence,
  };
  if (t._id) out._id = t._id;
  if (t.autoSource) out.autoSource = t.autoSource;
  return out;
}

function newTask(order) {
  return {
    _key: genLocalKey(),
    label: '',
    phase: 'opening',
    order,
    assignee: { kind: 'role', role: 'manager' },
    proof: 'none',
    recurrence: { kind: 'daily' },
  };
}

const fieldClass =
  'mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';
const labelClass = 'block text-xs font-medium text-gray-600';

function IconPlus({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
    </svg>
  );
}

function IconTrash({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
    </svg>
  );
}

/** One task row: label, phase, assignee, proof, an optional system signal, and its RecurrenceEditor. */
function TaskRow({ task, index, staff, onChange, onRemove }) {
  const taskLabelId = useId();
  // Falls back to a 1-based row NUMBER, not the bare word "task" (task-8
  // review round 2, Minor 8): two freshly-added blank rows both had
  // `task.label || 'task'` before this fix, so their Remove/Assign controls
  // shared the exact accessible names "Remove task" / "Assign task to" —
  // acting on either row was ambiguous to anything that queries by name
  // (a screen reader, or this feature's own tests).
  const label = task.label || `task ${index}`;

  // The picker offers the six concrete roles (never `custom` — it names no
  // actual job) plus every named person from listStaffNames. But a task can
  // arrive carrying a value neither list contains: a role of `custom` set
  // some other way, or a staff member who has since left (listStaffNames only
  // returns `isActive` staff). A <select> whose controlled `value` matches
  // none of its <option>s does NOT quietly reassign the underlying data —
  // React never fires `onChange` on its own, so `task.assignee` in state (and
  // therefore the save payload) stays exactly what it was. CORRECTED (task-8
  // review round 2, Minor 11 — the original version of this comment claimed
  // "an owner who saves this row untouched would silently reassign it",
  // which overstates it and was wrong): the real damage is DISPLAY only —
  // per the HTML spec a `<select>` with no matching `<option>` reports
  // `selectedIndex = -1` (`.value` reads back as `''`); this run's own bite
  // test observed happy-dom instead falling back to showing the FIRST listed
  // option as selected. Either way, an owner looking at the row sees the
  // wrong (or no) assignee, which is reason enough to render the real value
  // as an extra option rather than let the control lie about what the row
  // actually holds — the guard stays, just for the accurate reason.
  const currentAssignee = assigneeValue(task.assignee);
  const knownAssigneeValues = new Set([
    ...ROLES.map((r) => `role:${r}`),
    ...staff.map((s) => `staff:${String(s._id)}`),
  ]);
  const isUnknownAssignee = !knownAssigneeValues.has(currentAssignee);
  const unknownAssigneeLabel = task.assignee?.kind === 'staff'
    ? 'Former staff member (no longer active)'
    : `${ROLE_LABEL[task.assignee?.role] || task.assignee?.role || 'Unknown'} (not offered here)`;

  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1">
          {/* `htmlFor`/`id` pair, matching the new-process name input below
              (task-8 review round 2, Minor 7) — before this fix the label
              text existed but was never programmatically associated with
              anything: no `htmlFor`, didn't wrap the input, and the input
              carried no `id`/`aria-label` of its own, so this was the one
              control on the row with no accessible name at all. */}
          <label htmlFor={taskLabelId} className={labelClass}>Task</label>
          <input
            id={taskLabelId}
            type="text"
            value={task.label}
            onChange={(e) => onChange({ label: e.target.value })}
            placeholder="e.g. Fridge temperature check"
            className={fieldClass}
          />
        </div>
        <button
          type="button"
          aria-label={`Remove ${label}`}
          onClick={onRemove}
          className="mt-6 shrink-0 rounded-lg p-2 text-gray-400 transition hover:bg-danger-50 hover:text-danger-600"
        >
          <IconTrash />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <label className={labelClass}>Phase</label>
          <select
            aria-label={`Phase for ${label}`}
            value={task.phase}
            onChange={(e) => onChange({ phase: e.target.value })}
            className={fieldClass}
          >
            {PHASES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>

        <div>
          {/* Visible label stays static ("Assigned to") even though many rows
              render side by side — the per-task wording lives in aria-label
              below, which is what the accessible name (and this feature's
              tests) actually key off. Repeating the dynamic text visually on
              every row read as noisy once a process has more than a couple
              of tasks. */}
          <label className={labelClass}>Assigned to</label>
          <select
            aria-label={`Assign ${label} to`}
            value={currentAssignee}
            onChange={(e) => onChange({ assignee: assigneeFromValue(e.target.value) })}
            className={fieldClass}
          >
            {isUnknownAssignee && <option value={currentAssignee}>{unknownAssigneeLabel}</option>}
            <optgroup label="Role">
              {ROLES.map((r) => <option key={r} value={`role:${r}`}>{ROLE_LABEL[r]}</option>)}
            </optgroup>
            {staff.length > 0 && (
              <optgroup label="Team member">
                {staff.map((s) => (
                  <option key={s._id} value={`staff:${s._id}`}>
                    {s.name}{s.role ? ` · ${s.role}` : ''}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div>
          <label className={labelClass}>Proof</label>
          <select
            aria-label={`Proof for ${label}`}
            value={task.proof}
            disabled={!!task.autoSource}
            onChange={(e) => onChange({ proof: e.target.value })}
            className={`${fieldClass} disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400`}
          >
            {PROOFS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>

        <div>
          <label className={labelClass}>System signal</label>
          <select
            aria-label={`System signal for ${label}`}
            value={task.autoSource || ''}
            onChange={(e) => onChange({ autoSource: e.target.value || undefined })}
            className={fieldClass}
          >
            <option value="">None — hand-ticked</option>
            {AUTO_SOURCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </div>
      </div>

      {task.autoSource && (
        <p className="mt-2 text-xs font-medium text-primary-700">
          Ticked by the system — proof is disabled because no one taps this one.
        </p>
      )}

      <div className="mt-3 border-t border-gray-100 pt-3">
        <RecurrenceEditor value={task.recurrence} onChange={(recurrence) => onChange({ recurrence })} />
      </div>
    </div>
  );
}

/** One process card: name, its task list, Add task, and Save. */
function ProcessCard({ process, staff, onChangeTask, onAddTask, onRemoveTask, onSave, onDelete, saving, error, saved }) {
  const visibleTasks = process.tasks.filter((t) => !t._removed);

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-gray-100 bg-surface-50 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">{process.name}</h3>
          <p className="text-xs text-gray-500">{visibleTasks.length} task{visibleTasks.length === 1 ? '' : 's'}</p>
        </div>
        <button
          type="button"
          aria-label={`Delete ${process.name}`}
          onClick={onDelete}
          className="rounded-lg p-2 text-gray-400 transition hover:bg-danger-50 hover:text-danger-600"
        >
          <IconTrash />
        </button>
      </div>

      <div className="space-y-3 px-4 py-4">
        {visibleTasks.length === 0 ? (
          <p className="text-sm text-gray-500">No tasks yet. Add one below.</p>
        ) : (
          visibleTasks.map((task, idx) => (
            <TaskRow
              key={task._key}
              task={task}
              index={idx + 1}
              staff={staff}
              onChange={(patch) => onChangeTask(task._key, patch)}
              onRemove={() => onRemoveTask(task._key)}
            />
          ))
        )}

        <button
          type="button"
          onClick={onAddTask}
          className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-500 transition hover:border-primary-400 hover:text-primary-600"
        >
          <IconPlus /> Add task
        </button>

        {error && <Alert variant="error">{error}</Alert>}
        {saved && <Alert variant="success">Saved.</Alert>}

        <div className="flex justify-end">
          <Button onClick={onSave} loading={saving}>
            {`Save ${process.name}`}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export default function OpsBuilder({ restaurantId }) {
  const [processes, setProcesses] = useState([]);
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [createError, setCreateError] = useState('');

  const [savingId, setSavingId] = useState(null);
  const [saveErrors, setSaveErrors] = useState({});
  const [savedFlash, setSavedFlash] = useState({});
  // Keyed by process id, so a second Save on the same process replaces its
  // own pending timer rather than stacking one, and every pending timer is
  // cleared on unmount (task-8 review round 2, Minor 10 — leaving the Build
  // tab within the 2.5s flash window used to fire `setSavedFlash` on an
  // already-unmounted tree).
  const savedFlashTimers = useRef({});
  useEffect(() => () => {
    Object.values(savedFlashTimers.current).forEach(clearTimeout);
  }, []);

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    setPageError('');
    listOpsProcesses(restaurantId)
      .then((data) => setProcesses((data?.processes || []).map(hydrateProcess)))
      .catch((err) => {
        setProcesses([]);
        setPageError(err?.response?.data?.error || 'Could not load processes.');
      })
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!restaurantId) return;
    listStaffNames(restaurantId)
      .then(({ data }) => setStaff(Array.isArray(data) ? data : []))
      .catch(() => setStaff([]));
  }, [restaurantId]);

  const updateProcessLocal = (pid, updater) => {
    setProcesses((prev) => prev.map((p) => (p._id === pid ? updater(p) : p)));
  };

  const handleChangeTask = (pid, key, patch) => {
    updateProcessLocal(pid, (p) => ({
      ...p,
      tasks: p.tasks.map((t) => (t._key === key ? { ...t, ...patch } : t)),
    }));
  };

  const handleAddTask = (pid) => {
    updateProcessLocal(pid, (p) => ({
      ...p,
      tasks: [...p.tasks, newTask(p.tasks.filter((t) => !t._removed).length)],
    }));
  };

  // A soft tombstone, not a splice: the task stays in local state (still
  // carrying its `_id`) until Save actually runs, filtered out of the
  // rendered list and out of the save payload by the same `!t._removed`
  // check. See the module docblock for why this matters more than it looks.
  const handleRemoveTask = (pid, key) => {
    handleChangeTask(pid, key, { _removed: true });
  };

  const handleSave = async (process) => {
    const visible = process.tasks.filter((t) => !t._removed);
    // Client-side check before the network call, not a substitute for the
    // server's own validation (task-8 review round 2, Minor 9): without
    // this, "Add task" leaves `label: ''` with nothing stopping Save, and
    // the controller's `e.message` comes back verbatim — the owner would see
    // `OpsProcess validation failed: tasks.0.label: Path \`label\` is
    // required.` in the Alert. Naming which row is blank (1-based, matching
    // the numbering Minor 8 gives an unlabelled row's other controls) is
    // something the raw Mongoose message never did either.
    const blankIndex = visible.findIndex((t) => !t.label || !t.label.trim());
    if (blankIndex !== -1) {
      setSaveErrors((prev) => ({ ...prev, [process._id]: `Task ${blankIndex + 1} needs a label before this can be saved.` }));
      return;
    }
    setSavingId(process._id);
    setSaveErrors((prev) => ({ ...prev, [process._id]: '' }));
    try {
      const tasks = visible.map(taskToPayload);
      const res = await updateOpsProcess(restaurantId, process._id, {
        name: process.name,
        isActive: process.isActive,
        tasks,
      });
      const updated = res?.process;
      setProcesses((prev) => prev.map((p) => (p._id === process._id ? hydrateProcess(updated || { ...process, tasks }) : p)));
      setSavedFlash((prev) => ({ ...prev, [process._id]: true }));
      clearTimeout(savedFlashTimers.current[process._id]);
      savedFlashTimers.current[process._id] = setTimeout(
        () => setSavedFlash((prev) => ({ ...prev, [process._id]: false })),
        2500,
      );
    } catch (err) {
      setSaveErrors((prev) => ({ ...prev, [process._id]: err?.response?.data?.error || 'Could not save this process.' }));
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (process) => {
    if (!window.confirm(`Delete "${process.name}"? This cannot be undone.`)) return;
    try {
      await deleteOpsProcess(restaurantId, process._id);
      setProcesses((prev) => prev.filter((p) => p._id !== process._id));
    } catch (err) {
      setSaveErrors((prev) => ({ ...prev, [process._id]: err?.response?.data?.error || 'Could not delete this process.' }));
    }
  };

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) {
      setCreateError('A name is required.');
      return;
    }
    setCreateError('');
    try {
      const res = await createOpsProcess(restaurantId, { name, tasks: [] });
      const process = res?.process;
      // Filter out any existing entry with the same id before appending —
      // defensive against a duplicate React key, not just a test-fixture
      // artifact: a stale local list plus a server id collision (retry,
      // optimistic-then-real) would hit the same case.
      if (process) {
        setProcesses((prev) => [...prev.filter((p) => p._id !== process._id), hydrateProcess(process)]);
      }
      setNewName('');
      setCreating(false);
    } catch (err) {
      setCreateError(err?.response?.data?.error || 'Could not create this process.');
    }
  };

  return (
    <div className="space-y-4">
      {pageError && <Alert variant="error">{pageError}</Alert>}

      {loading ? (
        <div className="space-y-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : (
        <>
          {processes.length === 0 && !creating && !pageError && (
            <EmptyState
              icon={<IconClipboardList />}
              title="No processes yet."
              description="Build the checklist staff will tick off during their shift."
            />
          )}

          {processes.map((process) => (
            <ProcessCard
              key={process._id}
              process={process}
              staff={staff}
              onChangeTask={(key, patch) => handleChangeTask(process._id, key, patch)}
              onAddTask={() => handleAddTask(process._id)}
              onRemoveTask={(key) => handleRemoveTask(process._id, key)}
              onSave={() => handleSave(process)}
              onDelete={() => handleDelete(process)}
              saving={savingId === process._id}
              error={saveErrors[process._id]}
              saved={!!savedFlash[process._id]}
            />
          ))}

          {creating ? (
            <Card>
              <label htmlFor="ops-new-process-name" className={labelClass}>Process name</label>
              <input
                id="ops-new-process-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Daily operations"
                className={fieldClass}
                autoFocus
              />
              {createError && <p className="mt-2 text-xs font-medium text-danger-700">{createError}</p>}
              <div className="mt-3 flex justify-end gap-2">
                <Button
                  variant="secondary"
                  onClick={() => { setCreating(false); setNewName(''); setCreateError(''); }}
                >
                  Cancel
                </Button>
                <Button onClick={handleCreate}>Create</Button>
              </div>
            </Card>
          ) : (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-gray-300 px-4 py-3 text-sm font-medium text-gray-500 transition hover:border-primary-400 hover:text-primary-600"
            >
              <IconPlus /> New process
            </button>
          )}
        </>
      )}
    </div>
  );
}
