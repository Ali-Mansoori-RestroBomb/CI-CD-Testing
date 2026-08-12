import { useEffect, useState, useMemo, useCallback } from 'react';
import { getOpsToday, tickOpsEntry, uploadOpsPhoto } from '../../api/ops.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import { IconClipboardList } from '../../components/icons/index.jsx';

const todayYmd = () => new Date().toLocaleDateString('en-CA'); // browser-local 'YYYY-MM-DD'

const PHASE_ORDER = ['opening', 'during', 'closing'];
// "Start of day" / "End of day" rather than the more obvious "Opening" /
// "Closing": a task titled "Opening photo" or "Closing clean" (both real
// examples from this outlet's own checklist) sits in the SAME phase as its
// heading, and a heading spelled the same way collides with it under the
// text-matching rule React Testing Library's getByText uses (own direct-text
// per node — see task-7-report.md for the reproduction). Wording the heading
// differently keeps both readable and independently findable.
const PHASE_LABEL = { opening: 'Start of day', during: 'During the day', closing: 'End of day' };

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

/** Icon: clipboard with a check — inline SVG, no icon library, matching this page's task rows. */
function IconCheck() {
  return (
    <svg className="h-5 w-5 shrink-0 text-success-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  );
}

/** One task row inside a phase card — label, who it's for, status, and the tick control. */
function TaskRow({ entry, onComplete, submitting, rowError }) {
  const [note, setNote] = useState('');
  const [photoFile, setPhotoFile] = useState(null);
  const isDone = entry.status === 'done';
  // The whole point of `auto` is that offering a control the server will 400 on
  // reads as broken software (task-7 brief). Gated independently of `status` so
  // the bite test (Step 7 — drop this and render the button unconditionally)
  // has something real to break: see task-7-report.md.
  const canTick = !isDone && !entry.auto;
  const noteId = `ops-note-${entry.taskId}`;
  const photoId = `ops-photo-${entry.taskId}`;

  const handleClick = () => {
    onComplete(entry, { note: note.trim(), photoFile });
  };

  return (
    <div className="flex flex-col gap-2 border-b border-gray-100 py-3 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {isDone && <IconCheck />}
          <p className="font-medium text-gray-900">{entry.label}</p>
        </div>
        <p className="mt-0.5 text-xs text-gray-500">For: {assigneeLabel(entry.assignee)}</p>

        {isDone && (
          <p className="mt-1 text-xs text-gray-500">
            {entry.auto ? (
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
            <label htmlFor={photoId} className="block text-xs font-medium text-gray-600">Photo</label>
            <input
              id={photoId}
              type="file"
              accept="image/*"
              onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
              className="mt-1 block w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-gray-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-gray-700 hover:file:bg-gray-200"
            />
          </div>
        )}

        {rowError && (
          <p className="mt-1 text-xs font-medium text-danger-700">{rowError}</p>
        )}
      </div>

      <div className="shrink-0">
        {isDone ? (
          <Badge variant="success">Done</Badge>
        ) : entry.auto ? (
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

  const [date, setDate] = useState(todayYmd);
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [rowErrors, setRowErrors] = useState({});
  const [submitting, setSubmitting] = useState({});

  const load = useCallback(() => {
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

  // Flatten every run's entries into one list, tagged with which run (and
  // process) they belong to — a task row needs its parent run's id to tick,
  // and an outlet with more than one process still gets one merged view per
  // phase rather than one section per process.
  const taggedEntries = useMemo(
    () => runs.flatMap((run) => run.entries.map((e) => ({ ...e, runId: run.id, processName: run.processName }))),
    [runs],
  );

  const phases = useMemo(() => {
    const byPhase = new Map();
    for (const e of taggedEntries) {
      if (!byPhase.has(e.phase)) byPhase.set(e.phase, []);
      byPhase.get(e.phase).push(e);
    }
    // Known phases first, in the fixed order; anything unrecognised still shows
    // rather than silently vanishing.
    const known = PHASE_ORDER.filter((p) => byPhase.has(p)).map((p) => [p, byPhase.get(p)]);
    const rest = [...byPhase.entries()].filter(([p]) => !PHASE_ORDER.includes(p));
    return [...known, ...rest];
  }, [taggedEntries]);

  const handleComplete = async (entry, { note, photoFile }) => {
    const key = `${entry.runId}:${entry.taskId}`;
    setRowErrors((prev) => ({ ...prev, [key]: '' }));
    setSubmitting((prev) => ({ ...prev, [key]: true }));
    try {
      let body = {};
      if (entry.proof === 'note') {
        body = { note };
      } else if (entry.proof === 'photo' && photoFile) {
        const { url } = await uploadOpsPhoto(restaurantId, photoFile);
        body = { photoUrl: url };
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
              photoUrl: body.photoUrl ?? e.photoUrl,
            }
          )),
        }
      )));
    } catch (err) {
      setRowErrors((prev) => ({ ...prev, [key]: err?.response?.data?.error || 'Could not complete this task.' }));
    } finally {
      setSubmitting((prev) => ({ ...prev, [key]: false }));
    }
  };

  const doneCount = (entries) => entries.filter((e) => e.status === 'done').length;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Operations"
        description="Today's checklist for the outlet."
      />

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
      ) : phases.length === 0 && !pageError ? (
        <EmptyState
          icon={<IconClipboardList />}
          title="No operations set up yet."
          description="Ask the owner to set up a daily checklist from Settings."
        />
      ) : (
        <div className="space-y-4">
          {phases.map(([phase, entries]) => (
            <Card key={phase} padding="none" className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-gray-100 bg-surface-50 px-4 py-3">
                <h2 className="text-sm font-semibold text-gray-900">{PHASE_LABEL[phase] || phase}</h2>
                <span className="text-xs font-medium text-gray-500">{doneCount(entries)}/{entries.length}</span>
              </div>
              <div className="px-4">
                {entries.map((entry) => (
                  <TaskRow
                    key={`${entry.runId}:${entry.taskId}`}
                    entry={entry}
                    submitting={!!submitting[`${entry.runId}:${entry.taskId}`]}
                    rowError={rowErrors[`${entry.runId}:${entry.taskId}`]}
                    onComplete={handleComplete}
                  />
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
