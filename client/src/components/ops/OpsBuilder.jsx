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
import CategoryEditor from './CategoryEditor.jsx';
import TemplatePicker from './TemplatePicker.jsx';
import StaffPreview from './StaffPreview.jsx';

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
 *
 * THE SAME LANDMINE, ONE LEVEL UP (task-5 brief — the third time this shape
 * has appeared in this feature): `categories` is replaced wholesale exactly
 * like `tasks`, and a task names its section by a category's `key`, not by
 * array position or label. `categoryToPayload` below round-trips `key` on
 * every category for exactly the reason `taskToPayload` round-trips `_id` —
 * drop it and a rename becomes a delete-plus-create, orphaning every task
 * still pointing at the old key. The difference from the task-list case:
 * Task 3's server-side `categoryProblem` guard now REFUSES a save that would
 * do this, with a 400 naming the count and the section — so the failure mode
 * here is a visible error, not silent data loss, as long as this component's
 * own error handling actually surfaces that 400 rather than swallowing it
 * (`handleSave`'s catch block already does, via `saveErrors`).
 */

const ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];
const ROLE_LABEL = {
  manager: 'Manager', supervisor: 'Supervisor', kitchen: 'Kitchen', cashier: 'Cashier',
  captain: 'Captain', accountant: 'Accountant', custom: 'Custom',
};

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

/** A stable React key per task, `_id` when the server already minted one.
 *
 *  Also recovers `category` from the deprecated `phase` field for a
 *  pre-migration task that has never been re-saved through this builder yet
 *  — OpsProcess.js keeps `phase` alive on the schema on purpose for exactly
 *  this window (Task 2's migration). Review round 2, Important 1: without
 *  this, such a task's `category` reads as `''`, the Section `<select>`
 *  (whose `value=""` matches no real `<option>`) silently falls back to
 *  showing the FIRST section rather than the task's real one — the same
 *  `<select>`-with-no-matching-option quirk the assignee picker's own guard
 *  already documents — and `taskToPayload` never sent `phase`, so the only
 *  surviving trace of the task's real section was discarded on the next
 *  Save. Recovering it here, once, at load time, means the rest of this
 *  component never special-cases it again: from this point on the task
 *  genuinely carries a real `category`, correct on screen AND on save. If
 *  the recovered value doesn't match any of THIS process's current
 *  categories, `TaskRow`'s existing unknown-category guard renders it
 *  honestly as an extra option rather than defaulting silently — the same
 *  protection it already gives a stale `category`. */
function keyTask(task) {
  const category = task.category || task.phase || '';
  return { ...task, category, _key: task._id ? String(task._id) : task._key || genLocalKey() };
}

function hydrateProcess(p) {
  return { ...p, tasks: Array.isArray(p.tasks) ? p.tasks.map(keyTask) : [] };
}

/** This process's categories in display order — CategoryEditor sorts its own
 *  `value` prop the same way, so this exists purely for the places outside
 *  it (the task row's Section picker, a new task's default category) that
 *  need the same order without re-deriving it differently. */
function sortedCategories(process) {
  return [...(Array.isArray(process?.categories) ? process.categories : [])]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function assigneeValue(assignee) {
  if (assignee?.kind === 'staff' && assignee.staffId) return `staff:${assignee.staffId}`;
  return `role:${assignee?.role || 'manager'}`;
}

function assigneeFromValue(v) {
  if (v.startsWith('staff:')) return { kind: 'staff', staffId: v.slice(6) };
  return { kind: 'role', role: v.slice(5) };
}

/** Whether the picker can represent this assignee at all — a `custom` role
 *  (never offered) or a staff member who has since left.
 *
 *  Shared by the expand rule and by the row's own fallback `<option>` so the
 *  two cannot drift: the whole reason an unrepresentable assignee gets a
 *  fallback option is that the control would otherwise show a DIFFERENT name,
 *  and collapsing the row hides that lie rather than fixing it.
 *
 *  Note `assigneeValue` defaults a missing assignee to `role:manager`, which
 *  IS offered — so a brand-new row and a template row both read as known and
 *  stay collapsed, which is the point of narrowing this trigger. */
function isAssigneeUnknown(assignee, staff) {
  const known = new Set([
    ...ROLES.map((r) => `role:${r}`),
    ...(Array.isArray(staff) ? staff : []).map((s) => `staff:${String(s._id)}`),
  ]);
  return !known.has(assigneeValue(assignee));
}

/** task-6 brief: a row that already carries a non-default value must open
 *  expanded — collapsing an existing photo requirement or system signal
 *  behind "More options" makes it invisible, worse than the crowding the
 *  collapse fixes. Matched to `newTask`'s own defaults (`proof: 'none'`, no
 *  `autoSource`, `recurrence: { kind: 'daily' }`) so a freshly-added blank
 *  row — which carries exactly those defaults — starts collapsed, and
 *  nothing else does by accident.
 *
 *  FIXED (final review, finding 3): an explicit (non-manager) assignee used
 *  to be a fourth trigger here. It made templates — the flagship "start from
 *  a template" path (task-7) — nearly useless for progressive disclosure:
 *  cafe-daily's 10 tasks, full-day's 14 and closing-routine's 6 all name a
 *  real role for almost every row (a cashier counts the till, kitchen cleans
 *  the machine), so applying one landed the owner on the exact wall of open
 *  dropdowns this whole task exists to prevent. Unlike a photo requirement or
 *  a system signal — which change what staff must actually DO and would be
 *  actively misleading hidden behind a collapsed control — who is assigned
 *  is not a fact whose absence from view could mislead anyone: the row still
 *  says "Assigned to" is one click away, and an owner reviewing a template's
 *  rows cares first about the checklist itself, not who is on the rota for
 *  each line. So assignee no longer forces a row open; only proof, autoSource
 *  and a non-daily recurrence do. */
function hasNonDefaultConfig(task, staff) {
  const hasProof = !!task.proof && task.proof !== 'none';
  const hasAutoSource = !!task.autoSource;
  const kind = task.recurrence?.kind;
  const nonDailyRecurrence = !!kind && kind !== 'daily';
  // The one assignee case that DOES belong here. An ordinary assignee is not
  // a fact whose absence from view could mislead (see the docblock above) —
  // but one the picker cannot represent is, because the collapsed row's
  // control would report somebody else entirely. Task 5 added a fallback
  // `<option>` precisely so that value stays visible; hiding the whole field
  // behind a disclosure would undo it.
  return hasProof || hasAutoSource || nonDailyRecurrence
    || isAssigneeUnknown(task.assignee, staff);
}

/** Outgoing shape for one task. `_id` and `order` are the two fields that are
 *  silently lost if they are not sent back explicitly — see the module
 *  docblock. `autoSource` is only included when actually set: sending
 *  `autoSource: undefined` is fine over JSON (it just vanishes), but leaving
 *  it out entirely here keeps this function honest about only ever adding
 *  fields the schema recognises. `category` (not the deprecated `phase`) is
 *  what the server now requires — sending `phase` is what made every save
 *  from this UI 400 between Task 3 and this one (see the module docblock). */
function taskToPayload(t, i) {
  const out = {
    label: t.label,
    category: t.category,
    order: t.order ?? i,
    assignee: t.assignee,
    proof: t.proof,
    recurrence: t.recurrence,
  };
  if (t._id) out._id = t._id;
  if (t.autoSource) out.autoSource = t.autoSource;
  return out;
}

/** Outgoing shape for one category. `key` is the round-trip landmine — see
 *  the module docblock. `label` and `order` are the only other fields
 *  CategorySchema knows about, so this is intentionally as narrow as
 *  `taskToPayload` is: nothing this component doesn't recognise rides along
 *  by accident. */
function categoryToPayload(c) {
  return { key: c.key, label: c.label, order: c.order, dueBy: c.dueBy || '' };
}

function newTask(order, category) {
  return {
    _key: genLocalKey(),
    label: '',
    category: category || '',
    order,
    assignee: { kind: 'role', role: 'manager' },
    proof: 'none',
    recurrence: { kind: 'daily' },
  };
}

/** One template task -> one local, unsaved builder task. No `_id` — this
 *  task has never touched the server, so `taskToPayload` will correctly omit
 *  `_id` and let the server mint a real one on Save, same as any other
 *  freshly-added row (see `newTask` above and the module docblock's
 *  `_id`-round-trip landmine). Deep-copies `assignee`/`recurrence` so two
 *  tasks built from the same template object never share a mutable
 *  reference — editing one row's recurrence in the builder must not silently
 *  change another row that happened to start from the same template shape. */
function taskFromTemplate(t, order) {
  return {
    _key: genLocalKey(),
    label: t.label,
    category: t.category,
    order,
    assignee: t.assignee ? { ...t.assignee } : { kind: 'role', role: 'manager' },
    proof: t.proof || 'none',
    recurrence: { ...t.recurrence },
    ...(t.autoSource ? { autoSource: t.autoSource } : {}),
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

/** One task row: label, section, assignee, proof, an optional system signal, and its
 *  RecurrenceEditor. Task and Section stay visible unconditionally — everything else
 *  (Assigned to / What staff must attach / Tick itself when… / Repeats) sits behind a
 *  "More options" disclosure, defaulting open only when the row already needs it
 *  (`hasNonDefaultConfig`). Fields that are collapsed are not rendered at all, not just
 *  visually hidden — a `<select>` a screen reader (or a `queryBy*` in a test) can still
 *  find behind `display:none` would be a control that's "there" and "not there" at the
 *  same time, which is worse than picking one honestly. */
function TaskRow({ task, index, staff, categories, onChange, onRemove }) {
  const taskLabelId = useId();
  const taskHintId = useId();
  const sectionHintId = useId();
  const moreOptionsPanelId = useId();
  const assigneeHintId = useId();
  const proofHintId = useId();
  const autoSourceHintId = useId();
  const recurrenceHintId = useId();

  // Lazy initializer: read once, at mount, from whatever this row already
  // carries. Deliberately NOT recomputed on every render — an owner who
  // manually collapses an already-expanded row (say, after reading the
  // photo-proof requirement once) should stay collapsed on the next
  // keystroke, not get yanked back open because `task.proof` is still
  // 'photo'. The rule is about the row's INITIAL state, not a live one.
  const [expanded, setExpanded] = useState(() => hasNonDefaultConfig(task, staff));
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
  // Shared with the expand rule (`hasNonDefaultConfig`) so a value the picker
  // cannot show always arrives in an OPEN row — the fallback option below is
  // worthless behind a collapsed disclosure.
  const isUnknownAssignee = isAssigneeUnknown(task.assignee, staff);
  const unknownAssigneeLabel = task.assignee?.kind === 'staff'
    ? 'Former staff member (no longer active)'
    : `${ROLE_LABEL[task.assignee?.role] || task.assignee?.role || 'Unknown'} (not offered here)`;

  // Same guard, same reasoning, as the assignee picker just above: `category`
  // is scoped to THIS process (task-5 brief), and CategoryEditor already
  // refuses to delete a section this process's own tasks still use — but a
  // task can still arrive pointing at a key not (or no longer) in
  // `categories` from outside this component's control: a second tab that
  // deleted the section this task was on, or (review round 2, Important 1) a
  // pre-migration task whose `phase` didn't resolve to any of THIS process's
  // current keys (`keyTask`'s recovery already handles the case where it
  // does). Rendering it as an extra option keeps the row honest about what
  // it actually holds, rather than a `<select>` silently showing some other
  // section as selected. The server's own `categoryProblem` guard (task 3)
  // is what actually stops a save in this state — it names the count and
  // section — this is purely so the row doesn't lie in the meantime.
  //
  // FIXED (review round 2, Important 1): this used to also require
  // `currentCategory !== ''` before flagging anything, which excluded the
  // exact case the comment above claimed to cover — a task with literally no
  // category at all (empty string is falsy, so `keyTask`'s own recovery had
  // nothing to recover FROM) silently matched no `<option>` and fell back to
  // showing the first one, same as the bug this guard exists to prevent.
  // Only exempted when `categories` itself is empty — with nothing "known"
  // to compare against, flagging `''` as unrecognised would be a message
  // about nothing.
  const currentCategory = task.category || '';
  const knownCategoryKeys = new Set((categories || []).map((c) => c.key));
  const isUnknownCategory = knownCategoryKeys.size > 0 && !knownCategoryKeys.has(currentCategory);
  const unknownCategoryLabel = currentCategory
    ? `${currentCategory} (not in this process anymore)`
    : 'No section set (choose one before saving)';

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
            aria-describedby={taskHintId}
            className={fieldClass}
          />
          <p id={taskHintId} className="mt-1 text-[11px] text-gray-500">What staff will see on their phone</p>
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

      {/* Task + Section are the only two fields shown unconditionally — task-6
          brief: "Collapsed shows Task + Section." Everything else (who it's
          assigned to, what proof it needs, whether the system ticks it, how
          it repeats) is a decision most rows never need to touch, so it sits
          behind "More options" below rather than crowding every row on the
          screen with four dropdowns most owners will never open. */}
      <div className="mt-3 max-w-xs">
        <label className={labelClass}>Section</label>
        <select
          aria-label={`Section for ${label}`}
          aria-describedby={sectionHintId}
          value={currentCategory}
          onChange={(e) => onChange({ category: e.target.value })}
          className={fieldClass}
        >
          {isUnknownCategory && (
            <option value={currentCategory}>{unknownCategoryLabel}</option>
          )}
          {(categories || []).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <p id={sectionHintId} className="mt-1 text-[11px] text-gray-500">Where this sits in the day</p>
      </div>

      <div className="mt-3">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={moreOptionsPanelId}
          onClick={() => setExpanded((v) => !v)}
          className="text-xs font-semibold text-primary-600 transition hover:text-primary-700"
        >
          {expanded ? 'Fewer options' : 'More options'}
        </button>
      </div>

      {expanded && (
        <div id={moreOptionsPanelId} className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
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
                aria-describedby={assigneeHintId}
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
              <p id={assigneeHintId} className="mt-1 text-[11px] text-gray-500">
                Anyone with this role can tick it — the record shows who did
              </p>
            </div>

            <div>
              {/* Relabelled from the bare "Proof" (task-6 brief) — the
                  accessible name still carries the per-row disambiguation
                  ("... for {label}") the same way "Assigned to" does above,
                  it just leads with the words an owner actually reads. */}
              <label className={labelClass}>What staff must attach</label>
              <select
                aria-label={`What staff must attach for ${label}`}
                aria-describedby={proofHintId}
                value={task.proof}
                disabled={!!task.autoSource}
                onChange={(e) => onChange({ proof: e.target.value })}
                className={`${fieldClass} disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400`}
              >
                {PROOFS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
              <p id={proofHintId} className="mt-1 text-[11px] text-gray-500">Nothing, a short note, or a photo</p>
            </div>

            <div>
              {/* Relabelled from the bare "System signal" (task-6 brief) —
                  same disambiguation pattern as the two fields above. */}
              <label className={labelClass}>Tick itself when…</label>
              <select
                aria-label={`Tick itself when… for ${label}`}
                aria-describedby={autoSourceHintId}
                value={task.autoSource || ''}
                onChange={(e) => onChange({ autoSource: e.target.value || undefined })}
                className={fieldClass}
              >
                <option value="">None — hand-ticked</option>
                {AUTO_SOURCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
              <p id={autoSourceHintId} className="mt-1 text-[11px] text-gray-500">
                RestroBomb already sees this happen, so nobody re-declares it
              </p>
            </div>
          </div>

          {task.autoSource && (
            <p className="text-xs font-medium text-primary-700">
              Ticked by the system — proof is disabled because no one taps this one.
            </p>
          )}

          {/* RecurrenceEditor already renders its own "Repeats" label on the
              kind <select> it owns — this component (task 6's brief scopes
              the edit to OpsBuilder.jsx only) can't reach inside it to wire
              an `aria-describedby` onto that specific control, so the hint is
              associated with a `role="group"` wrapper instead: a legitimate,
              commonly-used pattern for a composite widget that doesn't expose
              its own describedby hook, and it still gives a screen reader an
              accessible description via the exact same API
              (`toHaveAccessibleDescription` reads it the same way). */}
          <div
            role="group"
            aria-label="Repeats"
            aria-describedby={recurrenceHintId}
            className="border-t border-gray-100 pt-3"
          >
            <RecurrenceEditor value={task.recurrence} onChange={(recurrence) => onChange({ recurrence })} />
            <p id={recurrenceHintId} className="mt-1 text-[11px] text-gray-500">
              Which days this appears. Every day unless you narrow it
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/** One process card: name, its sections, task list, Add task, and Save. */
function ProcessCard({
  process, staff, onChangeCategories, onChangeTask, onAddTask, onRemoveTask, onSave, onDelete,
  saving, error, saved, templateOffered, onApplyTemplate, onStartEmpty,
}) {
  const visibleTasks = process.tasks.filter((t) => !t._removed);
  const categories = sortedCategories(process);
  // Shown only the moment this process genuinely has no tasks yet, AND the
  // owner hasn't already dismissed it this session (task-7 brief: offered
  // "when a process has no tasks, and from New process" — the latter is
  // just the former's first instant, since a freshly created process starts
  // with zero tasks). "Add task" below is unaffected either way — it is
  // rendered unconditionally, so a process this picker is showing for can
  // still be built by hand without ever touching a template.
  const showTemplatePicker = visibleTasks.length === 0 && templateOffered;

  // How many of THIS process's live tasks currently sit in each section —
  // CategoryEditor uses this to refuse deleting an occupied one in the UI,
  // ahead of the server's own `categoryProblem` guard doing the same thing
  // for real. Computed here, not inside CategoryEditor, because only this
  // level has the task list to count.
  const taskCounts = {};
  for (const t of visibleTasks) {
    if (t.category) taskCounts[t.category] = (taskCounts[t.category] || 0) + 1;
  }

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
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Sections</h4>
          <CategoryEditor value={process.categories} onChange={onChangeCategories} taskCounts={taskCounts} />
        </div>

        <div className="space-y-3 border-t border-gray-100 pt-3">
          {showTemplatePicker ? (
            <TemplatePicker onChoose={onApplyTemplate} onStartEmpty={onStartEmpty} />
          ) : visibleTasks.length === 0 ? (
            <p className="text-sm text-gray-500">No tasks yet. Add one below.</p>
          ) : (
            visibleTasks.map((task, idx) => (
              <TaskRow
                key={task._key}
                task={task}
                index={idx + 1}
                staff={staff}
                categories={categories}
                onChange={(patch) => onChangeTask(task._key, patch)}
                onRemove={() => onRemoveTask(task._key)}
              />
            ))
          )}
        </div>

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

  // Per-process: has the owner already dismissed TemplatePicker for this
  // process (clicked "Start empty")? Keyed by process id, defaulting to
  // "not dismissed" (`!templateDismissed[pid]`) for every process this
  // session hasn't seen yet, including one just created by "New process" —
  // that's what makes the picker appear there too without any separate
  // code path (task-7 brief: "when a process has no tasks, and from New
  // process" collapse into the same condition, since a freshly created
  // process always starts at zero tasks). Choosing a template also makes
  // this moot going forward: `visibleTasks.length === 0` alone stops being
  // true the instant its tasks land in state, regardless of this flag.
  const [templateDismissed, setTemplateDismissed] = useState({});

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

  // CategoryEditor already emits the WHOLE array on every change (its own
  // module docblock) — this just lifts that into process state, the same
  // shallow replace `handleChangeTask` does for one task's fields.
  const handleChangeCategories = (pid, categories) => {
    updateProcessLocal(pid, (p) => ({ ...p, categories }));
  };

  const handleAddTask = (pid) => {
    updateProcessLocal(pid, (p) => {
      // A freshly added task needs SOME category to be valid the moment it
      // reaches the server (`category` is required, task-1) — the process's
      // own first section by display order, so it lands somewhere sensible
      // by default rather than forcing the owner to pick before Save even
      // attempts a save. Empty only in the (unusual) case a process has been
      // edited down to zero sections; the Section picker then simply has no
      // options until one exists again.
      const category = sortedCategories(p)[0]?.key || '';
      return {
        ...p,
        tasks: [...p.tasks, newTask(p.tasks.filter((t) => !t._removed).length, category)],
      };
    });
  };

  // A soft tombstone, not a splice: the task stays in local state (still
  // carrying its `_id`) until Save actually runs, filtered out of the
  // rendered list and out of the save payload by the same `!t._removed`
  // check. See the module docblock for why this matters more than it looks.
  const handleRemoveTask = (pid, key) => {
    handleChangeTask(pid, key, { _removed: true });
  };

  // Fills the builder from a template — LOCAL state only, exactly like every
  // other edit in this component (`handleChangeCategories`, `handleAddTask`).
  // No network call happens here: choosing a template must not save
  // anything, so the owner can still edit or delete any row before ever
  // hitting Save (task-7 brief). `categories` and `tasks` are replaced
  // wholesale together, the same pairing `handleSave` sends to the server —
  // a template's tasks name sections by THIS template's own keys, so the two
  // must land in state together, never one without the other.
  const handleApplyTemplate = (pid, template) => {
    updateProcessLocal(pid, (p) => ({
      ...p,
      categories: template.categories.map((c) => ({ ...c })),
      tasks: template.tasks.map((t, i) => taskFromTemplate(t, i)),
    }));
    setTemplateDismissed((prev) => ({ ...prev, [pid]: true }));
  };

  // "Start empty": no task or category change at all, just stop offering the
  // picker for this process so the owner sees the plain "No tasks yet. Add
  // one below." state (and the always-present Add task button) instead.
  const handleStartEmpty = (pid) => {
    setTemplateDismissed((prev) => ({ ...prev, [pid]: true }));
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
      // `categories` rides in the SAME save as `tasks` — both replaced
      // wholesale together (module docblock, and opsProcess.controller.js's
      // createProcess/updateProcess). `categoryToPayload` round-trips `key`
      // on every one, the landmine this task exists to close.
      const categories = sortedCategories(process).map(categoryToPayload);
      const res = await updateOpsProcess(restaurantId, process._id, {
        name: process.name,
        isActive: process.isActive,
        categories,
        tasks,
      });
      const updated = res?.process;
      setProcesses((prev) => prev.map((p) => (p._id === process._id ? hydrateProcess(updated || { ...process, categories, tasks }) : p)));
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
            // The live preview sits BESIDE this process's own card on a wide
            // screen, and stacks below it on a narrow one (task-8 brief) —
            // this wrapper owns that layout; StaffPreview itself only knows
            // how to be a phone-shaped panel, not where it sits next to.
            <div key={process._id} className="flex flex-col gap-4 lg:flex-row lg:items-start">
              <div className="min-w-0 flex-1">
                <ProcessCard
                  process={process}
                  staff={staff}
                  onChangeCategories={(categories) => handleChangeCategories(process._id, categories)}
                  onChangeTask={(key, patch) => handleChangeTask(process._id, key, patch)}
                  onAddTask={() => handleAddTask(process._id)}
                  onRemoveTask={(key) => handleRemoveTask(process._id, key)}
                  onSave={() => handleSave(process)}
                  onDelete={() => handleDelete(process)}
                  saving={savingId === process._id}
                  error={saveErrors[process._id]}
                  saved={!!savedFlash[process._id]}
                  templateOffered={!templateDismissed[process._id]}
                  onApplyTemplate={(template) => handleApplyTemplate(process._id, template)}
                  onStartEmpty={() => handleStartEmpty(process._id)}
                />
              </div>
              <StaffPreview
                process={process}
                // "Another process is active" (task-8 brief) — any OTHER
                // process for this outlet that isn't soft-deactivated, same
                // `isActive` flag materialiseRun/materialiseAll filter on
                // server-side (opsRun.service.js) to decide what actually
                // runs today.
                otherProcessActive={processes.some((p) => p._id !== process._id && p.isActive !== false)}
              />
            </div>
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
