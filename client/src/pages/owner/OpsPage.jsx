import { useEffect, useState, useMemo, useCallback } from 'react';
import { getOpsToday, tickOpsEntry, undoOpsEntry, uploadOpsPhoto, listOpsTasks, createOpsTask, updateOpsTask, submitOpsTask, reviewOpsTask, getOpsReport, listOpsAwards, createOpsAward } from '../../api/ops.js';
import { listStaffNames } from '../../api/staff.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import { IconClipboardList } from '../../components/icons/index.jsx';
import OpsBuilder from '../../components/ops/OpsBuilder.jsx';
import TaskList from '../../components/ops/TaskList.jsx';
import TaskComposer from '../../components/ops/TaskComposer.jsx';
import ComplianceReport from '../../components/ops/ComplianceReport.jsx';
import PeopleReport from '../../components/ops/PeopleReport.jsx';
import RuleBuilder from '../../components/ops/RuleBuilder.jsx';
import CaseList from '../../components/ops/CaseList.jsx';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import TaskStandards from '../../components/ops/TaskStandards.jsx';
import PhotoPicker from '../../components/ops/PhotoPicker.jsx';
import { groupIntoSections } from '../../utils/opsSections.js';

const todayYmd = () => new Date().toLocaleDateString('en-CA'); // browser-local 'YYYY-MM-DD'

// task-4: categories are now owner-defined per process (Task 1), so there is
// no fixed enum to sort by any more — the old PHASE_ORDER/PHASE_LABEL pair is
// gone. See the `sections` memo below for how display order is derived
// instead (first use wins, no sort).
//
// task-8: the grouping rule itself (normalise-and-fold, insertion order, no
// sort) moved to utils/opsSections.js so StaffPreview.jsx's live builder
// preview can share it rather than re-implement it — see that module's own
// docblock for the two properties that must survive any future edit here.

function formatDoneAt(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
}

function assigneeLabel(assignee) {
  if (!assignee) return 'Anyone';
  if (assignee.kind === 'staff') return 'A team member';
  if (assignee.role) return assignee.role.charAt(0).toUpperCase() + assignee.role.slice(1);
  return 'Anyone';
}

/**
 * Icon: a checkmark (not a clipboard — the path below is only the tick
 * itself; that docblock said otherwise until task-7 review, Minor 13). Inline
 * SVG, no icon library, shown next to a completed task's label.
 */
function IconCheck() {
  return (
    <svg className="h-5 w-5 shrink-0 text-success-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  );
}

/** Icon: a small picture frame, for a done photo-proof task's thumbnail link. */
function IconPhoto() {
  return (
    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 16l-5.5-5.5a1.5 1.5 0 00-2.12 0L5 19" />
    </svg>
  );
}

/** Icon: a counter-clockwise arrow, for undoing a tick. */
function IconUndo() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11" />
    </svg>
  );
}

/** A done entry's photos, whichever shape the server sent (photoUrls, or a legacy lone photoUrl). */
function entryPhotos(entry) {
  if (Array.isArray(entry.photoUrls) && entry.photoUrls.length) return entry.photoUrls;
  return entry.photoUrl ? [entry.photoUrl] : [];
}

/** One task row inside a section card — label, who it's for, status, and the tick control. */
function TaskRow({ entry, onComplete, onUndo, submitting, rowError, showProcessName }) {
  const [note, setNote] = useState('');
  const [photoFiles, setPhotoFiles] = useState([]);
  const isDone = entry.status === 'done';
  // `autoSource`, not `auto` (task-7 review, Important 2): `auto` only ever
  // turns true once the system has actually fired, so a task fed by a signal
  // that HASN'T fired yet (still `status: 'pending'`) was indistinguishable
  // from an ordinary hand-tickable one and rendered a button the server
  // 400s. `autoSource` is snapshotted onto the entry at materialisation
  // regardless of whether it has fired (opsRun.service.js's buildEntries,
  // opsRun.controller.js's getToday) — it is set the whole time this task is
  // system-fed, done or not, so it is what actually needs checking here. The
  // whole point of it is that offering a control the server will 400 on reads
  // as broken software (task-7 brief). Gated independently of `status` so the
  // bite test (Step 7 — drop this and render the button unconditionally) has
  // something real to break: see task-7-report.md.
  const canTick = !isDone && !entry.autoSource;
  const noteId = `ops-note-${entry.taskId}`;
  const photos = entryPhotos(entry);

  // Once the tick lands, drop what was staged — otherwise an Undo would
  // reopen the row still holding the very photo it was undone to replace.
  useEffect(() => {
    if (isDone) { setNote(''); setPhotoFiles([]); }
  }, [isDone]);

  const handleClick = () => {
    onComplete(entry, { note: note.trim(), photoFiles });
  };

  return (
    <div className="flex flex-col gap-2 border-b border-gray-100 py-3 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {isDone && <IconCheck />}
          <p className="font-medium text-gray-900">{entry.label}</p>
        </div>
        <p className="mt-0.5 text-xs text-gray-500">For: {assigneeLabel(entry.assignee)}</p>
        {/* More than one process is running today (task-7 review, Minor 12):
            a shared-name section merges every process's tasks that land in
            it, so without this a task gives no hint which checklist it came
            from. */}
        {showProcessName && entry.processName && (
          <p className="mt-0.5 text-xs text-gray-400">{entry.processName}</p>
        )}

        {isDone && (
          <p className="mt-1 text-xs text-gray-500">
            {entry.autoSource ? (
              <>Completed automatically by the system{entry.doneAt && ` at ${formatDoneAt(entry.doneAt)}`}</>
            ) : (
              <>
                Done by <span className="font-medium text-gray-700">{entry.doneByName || 'someone'}</span>
                {entry.doneAt && ` at ${formatDoneAt(entry.doneAt)}`}
              </>
            )}
          </p>
        )}
        {entry.note && <p className="mt-1 text-xs italic text-gray-500">&quot;{entry.note}&quot;</p>}
        {/* Photo proof was write-only until task-7 review, Important 5: the
            upload landed and ticked the task, but nothing ever showed the
            photo again — defeating the point of a proof a manager can check
            up on later. A thumbnail link is enough; the full image lives at
            the URL a click opens. */}
        {isDone && entry.proof === 'photo' && photos.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {photos.map((url, i) => {
              const n = photos.length > 1 ? ` ${i + 1}` : '';
              return (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg border border-gray-200 p-1 hover:border-primary-300"
                >
                  <img src={url} alt={`Proof photo${n} for ${entry.label}`} className="h-14 w-14 rounded object-cover" />
                  <span className="inline-flex items-center gap-1 pr-2 text-xs font-medium text-primary-700">
                    <IconPhoto /> View photo{n}
                  </span>
                </a>
              );
            })}
          </div>
        )}

        {canTick && entry.proof === 'note' && (
          <div className="mt-2">
            <label htmlFor={noteId} className="block text-xs font-medium text-gray-600">Note</label>
            <textarea
              id={noteId}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="What did you check?"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
        )}
        {canTick && entry.proof === 'photo' && (
          <div className="mt-2">
            <PhotoPicker files={photoFiles} onChange={setPhotoFiles} disabled={submitting} />
          </div>
        )}

        {rowError && (
          <p className="mt-1 text-xs font-medium text-danger-700">{rowError}</p>
        )}
      </div>

      <div className="shrink-0">
        {isDone ? (
          <div className="flex flex-col items-stretch gap-2 sm:items-end">
            <Badge variant="success">Done</Badge>
            {/* 9T-23: take back a wrong tick or a wrong photo. Offered only
                when the server says THIS caller may (today's run, their own
                tick or a manager) — `canUndo` comes from the same rule the
                undo endpoint enforces. */}
            {entry.canUndo && onUndo && (
              <button
                type="button"
                onClick={() => onUndo(entry)}
                disabled={submitting}
                aria-label={`Undo ${entry.label}`}
                className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-gray-300 px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                <IconUndo /> Undo
              </button>
            )}
          </div>
        ) : entry.autoSource ? (
          <Badge variant="info">Automatic</Badge>
        ) : (
          <Button
            size="sm"
            onClick={handleClick}
            loading={submitting}
            aria-label={`Mark ${entry.label} done`}
            className="min-h-[44px] w-full sm:w-auto"
          >
            {/* Visible label stays short ("Mark done") — the row above already
                shows the task title, and this keeps the tap target from
                wrapping on a narrow phone screen. The full "Mark <label> done"
                name is still what a screen reader (and this page's tests)
                sees, via aria-label. */}
            Mark done
          </Button>
        )}
      </div>
    </div>
  );
}

export default function OpsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  // The builder is owner/manager work — the server already refuses anyone
  // else on every ops/processes write route (opsProcess.controller.js's
  // `ownsRestaurant` sits behind the route-level role gate), so this is not
  // a second enforcement layer. It exists so the UI itself never implies a
  // cashier or kitchen account can use it (task-8 brief, "things the brief
  // does not tell you", point 4): the tab simply isn't offered.
  const canBuild = user?.role === 'owner' || user?.role === 'manager';
  // Assigning and reviewing are owner/manager work; DOING an assigned job is
  // not, so the Tasks tab itself is offered to everyone — see the route gates
  // in ops.routes.js, which split the same way.
  const canAssign = canBuild;
  // The People report (incentives / penalties) is flag-gated per outlet and, like Report, owner/manager only.
  const restaurant = useRestaurant();
  const canSeePeople = canBuild && !!restaurant?.flags?.opsIncentives;
  // Same flag + owner/manager for the decisions inbox; writing the RULES (and reversing an applied case) is owner only.
  const canSeeDecisions = canSeePeople;
  const isOwner = user?.role === 'owner';
  const canSeeRules = isOwner && !!restaurant?.flags?.opsIncentives;
  const [activeTab, setActiveTab] = useState('today');

  const [date, setDate] = useState(todayYmd);
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [rowErrors, setRowErrors] = useState({});
  const [submitting, setSubmitting] = useState({});

  // Assigned tasks. Loaded separately from the checklist, because a job and a
  // tick are different work with different lifecycles — see the ops
  // assigned-tasks spec for why they were deliberately not merged.
  const [tasks, setTasks] = useState([]);
  const [staff, setStaff] = useState([]);
  const [taskError, setTaskError] = useState('');
  const [busyTaskId, setBusyTaskId] = useState(null);

  // The Report tab. Its own date range, independent of Today's single date —
  // a report is read over weeks, a checklist over one day.
  const [report, setReport] = useState(null);
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');
  const [reportError, setReportError] = useState('');
  const [awards, setAwards] = useState([]);

  const load = useCallback(() => {
    // Same guard as the sibling this page's restaurantId sourcing was copied
    // from (ComplaintsPage.jsx:48) — task-7 review, Minor 10. Without it, a
    // render before the auth store has hydrated fires
    // `GET /restaurants/undefined/ops/today`. The effect below re-runs once
    // `restaurantId` becomes truthy, since it is one of `load`'s own
    // dependencies.
    if (!restaurantId) return;
    setLoading(true);
    setPageError('');
    getOpsToday(restaurantId, date)
      .then((data) => setRuns(data?.runs || []))
      .catch((err) => {
        setRuns([]);
        setPageError(err?.response?.data?.error || 'Could not load today’s checklist.');
      })
      .finally(() => setLoading(false));
  }, [restaurantId, date]);

  useEffect(() => {
    load();
  }, [load]);

  const loadTasks = useCallback(() => {
    if (!restaurantId) return;
    setTaskError('');
    listOpsTasks(restaurantId, date)
      .then((data) => setTasks(data?.tasks || []))
      .catch((err) => {
        setTasks([]);
        setTaskError(err?.response?.data?.error || 'Could not load tasks.');
      });
  }, [restaurantId, date]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // Only an owner or manager assigns work, so only they need the people list.
  useEffect(() => {
    if (!restaurantId || !canAssign) return;
    // `listStaffNames` returns the RAW axios response — it does not unwrap
    // `.data` the way api/ops.js's helpers do. Reading the response object as
    // if it were the array left `staff.length` undefined, so the composer's
    // "A person" group silently never rendered and every task could only be
    // assigned to a role. Same unwrap OpsBuilder.jsx uses.
    listStaffNames(restaurantId)
      .then(({ data }) => setStaff(Array.isArray(data) ? data : []))
      .catch(() => setStaff([]));   // the composer still works with roles alone
  }, [restaurantId, canAssign]);

  const handleCreateTask = (body) => {
    setBusyTaskId('new');
    createOpsTask(restaurantId, body)
      .then(loadTasks)
      .catch((err) => setTaskError(err?.response?.data?.error || 'Could not create that task.'))
      .finally(() => setBusyTaskId(null));
  };

  const handleSubmitTask = async (taskId, { note, photoFiles = [] }) => {
    setBusyTaskId(taskId);
    setTaskError('');
    try {
      // The photo goes through the SAME endpoint the checklist uses — no
      // second upload path, and no second place for the multipart header to
      // be got wrong.
      // One at a time: a phone on shop wifi uploading six 4 MB photos at once
      // is where these calls time out.
      const photoUrls = [];
      for (const f of photoFiles) photoUrls.push((await uploadOpsPhoto(restaurantId, f)).url);
      await submitOpsTask(restaurantId, taskId, { note, photoUrls });
      loadTasks();
    } catch (err) {
      setTaskError(err?.response?.data?.error || 'Could not hand that in.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const loadReport = useCallback(() => {
    if (!restaurantId || !canAssign) return;
    setReportError('');
    getOpsReport(restaurantId, reportFrom, reportTo)
      .then((data) => {
        setReport(data);
        // The server owns the default window; adopt whatever it used so the
        // inputs show the range the numbers are actually over.
        if (!reportFrom && data?.from) setReportFrom(data.from);
        if (!reportTo && data?.to) setReportTo(data.to);
      })
      .catch((err) => {
        setReport(null);
        setReportError(err?.response?.data?.error || 'Could not load the report.');
      });
    // Awards ride alongside rather than inside the report: the compliance
    // aggregation is a pure function over work items, and an award is not one.
    listOpsAwards(restaurantId, reportFrom, reportTo)
      .then((d) => setAwards(d?.awards || []))
      .catch(() => setAwards([]));
  }, [restaurantId, canAssign, reportFrom, reportTo]);

  const handleAward = ({ staffId, reason }) => {
    createOpsAward(restaurantId, { staffId, reason, periodFrom: reportFrom, periodTo: reportTo })
      .then(loadReport)
      .catch((err) => setReportError(err?.response?.data?.error || 'Could not record that award.'));
  };

  useEffect(() => {
    if (activeTab === 'report') loadReport();
  }, [activeTab, loadReport]);

  const handleEditTask = (taskId, body) => {
    setBusyTaskId(taskId);
    setTaskError('');
    updateOpsTask(restaurantId, taskId, body)
      .then(loadTasks)
      .catch((err) => setTaskError(err?.response?.data?.error || 'Could not save that change.'))
      .finally(() => setBusyTaskId(null));
  };

  const handleReviewTask = (taskId, body) => {
    setBusyTaskId(taskId);
    setTaskError('');
    reviewOpsTask(restaurantId, taskId, body)
      .then(loadTasks)
      .catch((err) => setTaskError(err?.response?.data?.error || 'Could not save that review.'))
      .finally(() => setBusyTaskId(null));
  };

  // Flatten every run's entries into one list, tagged with which run (and
  // process) they belong to — a task row needs its parent run's id to tick,
  // and an outlet with more than one process still gets one merged view per
  // section name rather than one section per process.
  const taggedEntries = useMemo(
    () => runs.flatMap((run) => run.entries.map((e) => ({ ...e, runId: run.id, processName: run.processName }))),
    [runs],
  );

  const sections = useMemo(() => {
    // Grouping itself now lives in utils/opsSections.js (task-8) — see that
    // module for the two rules this depends on: normalised-label grouping
    // (`categoryLabel` carries a three-layer server-side fallback, Task 3, so
    // it is populated even for runs materialised before the category
    // migration ran; `e.category` is the last-resort fallback here only for
    // the theoretical case both are empty) and first-use insertion order
    // (runs arrive in process creation order, entries in category order
    // within each).
    return groupIntoSections(taggedEntries, (e) => e.categoryLabel || e.category);
  }, [taggedEntries]);

  // More than one process running today (task-7 review, Minor 12) — only
  // then does a per-task process tag earn its place; a single-process outlet
  // (the common case) would just see its own process name repeated on every
  // row for no reason.
  const showProcessName = useMemo(
    () => new Set(runs.map((r) => r.processName)).size > 1,
    [runs],
  );

  const handleComplete = async (entry, { note, photoFiles = [] }) => {
    const key = `${entry.runId}:${entry.taskId}`;
    setRowErrors((prev) => ({ ...prev, [key]: '' }));
    setSubmitting((prev) => ({ ...prev, [key]: true }));
    try {
      let body = {};
      if (entry.proof === 'note') {
        body = { note };
      } else if (entry.proof === 'photo' && photoFiles.length) {
        const photoUrls = [];
        for (const f of photoFiles) photoUrls.push((await uploadOpsPhoto(restaurantId, f)).url);
        body = { photoUrls };
      }
      const res = await tickOpsEntry(restaurantId, entry.runId, entry.taskId, body);
      const updated = res?.entry || {};
      setRuns((prev) => prev.map((run) => (
        run.id !== entry.runId ? run : {
          ...run,
          entries: run.entries.map((e) => (
            e.taskId !== entry.taskId ? e : {
              ...e,
              status: updated.status || 'done',
              doneByName: updated.doneByName ?? e.doneByName,
              doneAt: updated.doneAt ?? new Date().toISOString(),
              note: body.note ?? e.note,
              photoUrls: updated.photoUrls ?? body.photoUrls ?? e.photoUrls,
              photoUrl: updated.photoUrl ?? body.photoUrls?.[0] ?? e.photoUrl,
              canUndo: updated.canUndo ?? true,
            }
          )),
        }
      )));
    } catch (err) {
      const msg = err?.response?.status === 413
        ? 'A photo is too large to upload. Try again with fewer or smaller photos.'
        : err?.response?.data?.error || 'Could not complete this task.';
      setRowErrors((prev) => ({ ...prev, [key]: msg }));
    } finally {
      setSubmitting((prev) => ({ ...prev, [key]: false }));
    }
  };

  const handleUndo = async (entry) => {
    const key = `${entry.runId}:${entry.taskId}`;
    setRowErrors((prev) => ({ ...prev, [key]: '' }));
    setSubmitting((prev) => ({ ...prev, [key]: true }));
    try {
      await undoOpsEntry(restaurantId, entry.runId, entry.taskId);
      setRuns((prev) => prev.map((run) => (
        run.id !== entry.runId ? run : {
          ...run,
          entries: run.entries.map((e) => (
            e.taskId !== entry.taskId ? e : {
              ...e, status: 'pending', doneByName: '', doneAt: null, note: '', photoUrl: '', photoUrls: [], canUndo: false,
            }
          )),
        }
      )));
    } catch (err) {
      setRowErrors((prev) => ({ ...prev, [key]: err?.response?.data?.error || 'Could not undo this task.' }));
    } finally {
      setSubmitting((prev) => ({ ...prev, [key]: false }));
    }
  };

  const doneCount = (entries) => entries.filter((e) => e.status === 'done').length;

  return (
    // Wider on Build: a task row (label + category + assignee + proof +
    // system signal + the RecurrenceEditor) needs real horizontal room, where
    // Today's section list reads better narrow and centered like a phone
    // screen (max-w-2xl, unchanged from task-7).
    <div className={`mx-auto ${activeTab === 'build' || activeTab === 'report' || activeTab === 'people' || activeTab === 'rules' || activeTab === 'decisions' ? 'max-w-4xl' : 'max-w-2xl'}`}>
      <PageHeader
        title="Operations"
        description={
          activeTab === 'build' ? 'Set up the daily checklist, and the jobs that repeat on a schedule.'
            : activeTab === 'tasks' ? 'Jobs assigned to a person or a role, with proof coming back.'
            : activeTab === 'report' ? 'Who is keeping up, which tasks fail, and the proof behind it.'
            : activeTab === 'people' ? "Each person's record: what they did, what they missed, and the money that follows."
            : activeTab === 'decisions' ? 'Penalties and incentives waiting for you to apply or waive.'
            : activeTab === 'rules' ? 'When a penalty or incentive is raised, and how much.'
            : "Today's checklist for the outlet."
        }
      />

      {/* The tab bar is offered to EVERYONE now, not just owner/manager: a
          cashier has their own assigned jobs to hand in, so hiding the bar
          from them would hide their own work. Build stays owner/manager. */}
      <div className="mb-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('today')}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            activeTab === 'today' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          Today
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('tasks')}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            activeTab === 'tasks' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          Tasks
        </button>
        {canAssign && (
          <button
            type="button"
            onClick={() => setActiveTab('report')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'report' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Report
          </button>
        )}
        {canSeePeople && (
          <button
            type="button"
            onClick={() => setActiveTab('people')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'people' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            People
          </button>
        )}
        {canSeeDecisions && (
          <button
            type="button"
            onClick={() => setActiveTab('decisions')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'decisions' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Decisions
          </button>
        )}
        {canSeeRules && (
          <button
            type="button"
            onClick={() => setActiveTab('rules')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'rules' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Rules
          </button>
        )}
        {canBuild && (
          <button
            type="button"
            onClick={() => setActiveTab('build')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'build' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Build
          </button>
        )}
      </div>

      {activeTab === 'people' && canSeePeople ? (
        <PeopleReport scope={{ restaurantId }} />
      ) : activeTab === 'decisions' && canSeeDecisions ? (
        <CaseList scope={{ restaurantId }} canReverse={isOwner} />
      ) : activeTab === 'rules' && canSeeRules ? (
        <RuleBuilder scope={{ restaurantId }} canWrite />
      ) : activeTab === 'build' ? (
        <>
          <OpsBuilder restaurantId={restaurantId} />
          {/* Repeating jobs sit under the checklist builder, not inside it:
              a checklist item is tick-and-move-on, a repeating job carries a
              name, a proof and a review. Same tab because both answer "how do
              we set up what happens every day". */}
          <TaskStandards restaurantId={restaurantId} />
        </>
      ) : activeTab === 'report' ? (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <label htmlFor="ops-report-from" className="shrink-0 text-sm font-medium text-gray-700">From</label>
            <input
              id="ops-report-from" type="date" value={reportFrom}
              onChange={(e) => setReportFrom(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <label htmlFor="ops-report-to" className="shrink-0 text-sm font-medium text-gray-700">To</label>
            <input
              id="ops-report-to" type="date" value={reportTo}
              onChange={(e) => setReportTo(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          {reportError && <Alert variant="error" className="mb-6">{reportError}</Alert>}
          <ComplianceReport report={report} awards={awards} onAward={handleAward} />
        </>
      ) : activeTab === 'tasks' ? (
        <>
          <div className="mb-5 flex items-center gap-2">
            <label htmlFor="ops-tasks-date" className="shrink-0 text-sm font-medium text-gray-700">Date</label>
            <input
              id="ops-tasks-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          {taskError && <Alert variant="error" className="mb-6">{taskError}</Alert>}
          {canAssign && <TaskComposer staff={staff} onCreate={handleCreateTask} busy={busyTaskId === 'new'} />}
          <TaskList
            tasks={tasks}
            canReview={canAssign}
            onSubmit={handleSubmitTask}
            onReview={handleReviewTask}
            onEdit={canAssign ? handleEditTask : null}
            people={staff}
            busyId={busyTaskId}
          />
        </>
      ) : (
        <>
          <div className="mb-5 flex items-center gap-2">
            <label htmlFor="ops-date-picker" className="shrink-0 text-sm font-medium text-gray-700">
              Date
            </label>
            <input
              id="ops-date-picker"
              type="date"
              value={date}
              max={todayYmd()}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          {pageError && (
            <Alert variant="error" className="mb-6">
              {pageError}
            </Alert>
          )}

          {loading ? (
            <div className="space-y-4">
              <SkeletonCard />
              <SkeletonCard />
            </div>
          ) : sections.length === 0 && !pageError ? (
            <EmptyState
              icon={<IconClipboardList />}
              title="No operations set up yet."
              description="Ask the owner to set up a daily checklist from Settings."
            />
          ) : (
            <div className="space-y-4">
              {sections.map((section) => {
                // Keyed and testid'd on `section.key` — groupIntoSections'
                // own normalised label, not the raw (per-process, non-shared)
                // category key — two processes whose owner both typed
                // "Opening" merge into the same section here, so their
                // entries must land under the same key too. Spaces collapse
                // to hyphens purely for a tidier attribute value; the
                // underlying grouping is unaffected.
                const testId = `ops-phase-${section.key.replace(/\s+/g, '-')}`;
                return (
                  // The outer div (not Card, which does not forward arbitrary
                  // props) carries data-testid (task-7 review, Important 4): a
                  // stable, semantic hook for tests to scope assertions to ONE
                  // section — the heading text alone is ambiguous once two
                  // sections can share a word.
                  <div key={section.key} data-testid={testId}>
                    <Card padding="none" className="overflow-hidden">
                      <div className="flex items-center justify-between border-b border-gray-100 bg-surface-50 px-4 py-3">
                        <h2 className="text-sm font-semibold text-gray-900">{section.label}</h2>
                        <span className="text-xs font-medium text-gray-500">{doneCount(section.items)}/{section.items.length}</span>
                      </div>
                      <div className="px-4">
                        {section.items.map((entry) => (
                          <TaskRow
                            key={`${entry.runId}:${entry.taskId}`}
                            entry={entry}
                            submitting={!!submitting[`${entry.runId}:${entry.taskId}`]}
                            rowError={rowErrors[`${entry.runId}:${entry.taskId}`]}
                            onComplete={handleComplete}
                            onUndo={handleUndo}
                            showProcessName={showProcessName}
                          />
                        ))}
                      </div>
                    </Card>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
