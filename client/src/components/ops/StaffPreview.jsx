import { useMemo } from 'react';
// Cross-package import, deliberate — the same pattern
// client/src/config/__tests__/opsTemplates.test.js already proves resolves
// from this package (that file's own header traces a reviewer mutating
// opsRecurrence.service.js itself and watching a client test go red on it).
// `appliesOn` is pure (no mongoose, no DB, no other import) — reusing the
// REAL function is what makes "is this due today" here answer exactly what
// the real Today screen (opsRun.service.js's buildEntries, which calls this
// same function) will answer once the process is saved. A client-side
// reimplementation of the recurrence rules would only ever prove itself
// consistent with itself.
import { appliesOn } from '../../../../server/src/services/opsRecurrence.service.js';
import { groupIntoSections } from '../../utils/opsSections.js';
import Badge from '../ui/Badge.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import Button from '../ui/Button.jsx';
import { IconClipboardList } from '../icons/index.jsx';

const todayYmd = () => new Date().toLocaleDateString('en-CA'); // browser-local 'YYYY-MM-DD', same formula OpsPage.jsx uses

/** Icon: a small picture frame — same mark OpsPage.jsx uses next to a done
 *  photo-proof task, reused here to flag that a task WILL require one. */
function IconPhoto() {
  return (
    <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 16l-5.5-5.5a1.5 1.5 0 00-2.12 0L5 19" />
    </svg>
  );
}

/** Icon: a short pencil line, for a note-proof requirement. */
function IconNote() {
  return (
    <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h10M4 18h7" />
    </svg>
  );
}

/** One task row as staff will actually see it today: label, an optional
 *  proof badge, and either the system's "Automatic" badge (no tick control —
 *  the real screen 400s a hand-tick on one of these, task-7 brief) or an
 *  inert stand-in for the real "Mark done" button. `disabled` throughout:
 *  this panel is a picture of the real screen, not a second copy of it —
 *  nothing here should look tappable in a way that invites tapping it. */
function PreviewTaskRow({ task }) {
  const label = task.label || 'Untitled task';
  return (
    <li className="flex items-start justify-between gap-2 rounded-lg border border-gray-100 px-2.5 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-gray-800">{label}</p>
        {task.proof === 'photo' && (
          <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-gray-500">
            <IconPhoto /> Photo required
          </span>
        )}
        {task.proof === 'note' && (
          <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-gray-500">
            <IconNote /> Note required
          </span>
        )}
      </div>
      <div className="shrink-0">
        {task.autoSource ? (
          <Badge variant="info">Automatic</Badge>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            disabled
            aria-label={`Mark ${label} done`}
            className="pointer-events-none text-xs"
          >
            Mark done
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * A live preview of today's staff screen, beside the builder as the owner
 * types.
 *
 * THE RULE THIS EXISTS TO PROTECT: reuse the real grouping rule and the real
 * recurrence rule, never re-implement either — see the imports above.
 * `groupIntoSections` is the exact function OpsPage.jsx's own `sections` memo
 * calls (utils/opsSections.js, extracted from OpsPage.jsx in this same task);
 * `appliesOn` is the exact function opsRun.service.js's `buildEntries` calls
 * server-side. A preview that computed either one its own way would drift
 * from the screen it claims to predict — worse than no preview, because
 * nothing would ever tell the owner it had drifted.
 *
 * @param {object} process the process currently being edited, in
 *   OpsBuilder.jsx's own local (possibly unsaved) shape: `categories[]` +
 *   `tasks[]`, where a removed-but-not-yet-saved task carries `_removed`.
 * @param {boolean} [otherProcessActive] whether another active process
 *   exists for this outlet — when true, staff will see today's screen as a
 *   MERGE of this process with at least one other, not this process alone.
 */
export default function StaffPreview({ process, otherProcessActive = false }) {
  const ymd = todayYmd();

  const visibleTasks = useMemo(
    () => (process?.tasks || []).filter((t) => !t._removed),
    [process?.tasks],
  );

  // "Today's view for the process being edited" (task-8 brief) — a task
  // whose recurrence excludes today is not shown here, same as it would not
  // materialise into today's real OpsRun.
  const dueToday = useMemo(
    () => visibleTasks.filter((t) => appliesOn(t.recurrence, ymd)),
    [visibleTasks, ymd],
  );

  const categoryLabelByKey = useMemo(() => {
    const map = new Map();
    for (const c of process?.categories || []) map.set(c.key, c.label);
    return map;
  }, [process?.categories]);

  const sections = useMemo(
    () => groupIntoSections(dueToday, (t) => categoryLabelByKey.get(t.category) || t.category || ''),
    [dueToday, categoryLabelByKey],
  );

  return (
    <div className="w-full shrink-0 lg:max-w-xs">
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white lg:sticky lg:top-4">
        <div className="border-b border-gray-100 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">What staff will see</p>
          <p className="text-sm font-semibold text-gray-900">Today</p>
        </div>

        {/* "Never implies it is the whole picture" (task-8 brief) — shown
            only once a second active process genuinely exists, since a
            single-process outlet (the common case) has nothing to merge
            with. Same trigger OpsPage.jsx's own `showProcessName` uses, one
            level up (there it is "more than one process ran today"; here it
            is "more than one process is set up", since this panel previews
            a process before it has ever run). */}
        {otherProcessActive && (
          <p className="border-b border-gray-100 bg-surface-50 px-4 py-2 text-xs text-gray-500">
            Your staff will see these alongside your other processes.
          </p>
        )}

        <div className="max-h-[32rem] overflow-y-auto px-4 py-3">
          {sections.length === 0 ? (
            <EmptyState
              icon={<IconClipboardList />}
              title="Nothing shows up today."
              description="Add a task with a recurrence that includes today, and it will appear here."
              className="border-none bg-transparent py-6"
            />
          ) : (
            <div className="space-y-4">
              {sections.map((section) => (
                <div key={section.key} data-testid={`ops-preview-section-${section.key.replace(/\s+/g, '-')}`}>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{section.label}</h3>
                  <ul className="mt-1.5 space-y-1.5">
                    {section.items.map((task) => (
                      <PreviewTaskRow key={task._key || task._id} task={task} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
