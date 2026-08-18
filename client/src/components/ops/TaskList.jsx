import { useState } from 'react';
import TaskHistory from './TaskHistory.jsx';

/**
 * The day's jobs.
 *
 * A job is not a checklist tick: it is assigned to someone, handed in with
 * proof, and can be sent back. `canReview` is the owner/manager view — the
 * server enforces the same split on the route, so this only decides what the
 * UI offers.
 */

const STATUS_STYLE = {
  open:      { label: 'To do',      cls: 'bg-gray-100 text-gray-700' },
  submitted: { label: 'Done',       cls: 'bg-primary-100 text-primary-700' },
  accepted:  { label: 'Accepted',   cls: 'bg-success-100 text-success-700' },
  flagged:   { label: 'Sent back',  cls: 'bg-warning-100 text-warning-800' },
};

function assigneeLabel(assignee) {
  if (!assignee) return 'Anyone';
  if (assignee.kind === 'staff') return 'A team member';
  if (assignee.role) return assignee.role.charAt(0).toUpperCase() + assignee.role.slice(1);
  return 'Anyone';
}

/** Icon: a small picture frame, marking a task that wants a photo. */
function IconPhoto() {
  return (
    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 16l-5.5-5.5a1.5 1.5 0 00-2.12 0L5 19" />
    </svg>
  );
}

/** Icon: a pencil, marking a task that wants a written note. */
function IconNote() {
  return (
    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.2 4.8a2 2 0 112.8 2.8L8 17.6l-3.6.8.8-3.6 10-10z" />
    </svg>
  );
}

function TaskCard({ task, canReview, onSubmit, onReview, busy }) {
  const [note, setNote] = useState('');
  const [photoFile, setPhotoFile] = useState(null);
  const [reason, setReason] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState('');

  const status = STATUS_STYLE[task.status] || STATUS_STYLE.open;
  // A sent-back task is actionable again — that is the whole point of a flag
  // being a transition rather than an ending.
  const canSubmit = task.status === 'open' || task.status === 'flagged';
  const canBeReviewed = canReview && task.status === 'submitted';

  const handleSubmit = () => {
    // Mirrors the server's own refusal, so the person is told before a round
    // trip rather than after one.
    if (task.proof === 'photo' && !photoFile) return setError('This task needs a photo.');
    if (task.proof === 'note' && !note.trim()) return setError('This task needs a note.');
    setError('');
    onSubmit(task._id, { note: note.trim(), photoFile });
  };

  const handleFlag = () => {
    if (!reason.trim()) return setError('Say what is wrong, so it can be fixed.');
    setError('');
    onReview(task._id, { action: 'flag', reason: reason.trim() });
  };

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">{task.title}</p>
          {task.details ? <p className="mt-0.5 text-sm text-gray-600">{task.details}</p> : null}
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
            <span>{assigneeLabel(task.assignee)}</span>
            {task.dueTime ? <span>by {task.dueTime}</span> : null}
            {task.proof === 'photo' ? <span className="inline-flex items-center gap-1"><IconPhoto /> photo</span> : null}
            {task.proof === 'note' ? <span className="inline-flex items-center gap-1"><IconNote /> note</span> : null}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${status.cls}`}>{status.label}</span>
      </div>

      {task.status === 'flagged' && task.flagReason ? (
        <p className="mt-3 rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-800">
          Sent back: {task.flagReason}
        </p>
      ) : null}

      {task.submittedBy?.name ? (
        <p className="mt-2 text-xs text-gray-500">Handed in by {task.submittedBy.name}</p>
      ) : null}

      {task.photoUrls?.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {task.photoUrls.map((url) => (
            <a key={url} href={url} target="_blank" rel="noreferrer" className="text-xs text-primary-600 underline">
              View photo
            </a>
          ))}
        </div>
      ) : null}

      {canSubmit ? (
        <div className="mt-3 space-y-2">
          {task.proof === 'note' ? (
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What did you do?"
              aria-label="Note"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          ) : null}
          {task.proof === 'photo' ? (
            <input
              type="file"
              accept="image/*"
              aria-label="Photo"
              onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
              className="w-full text-sm text-gray-600"
            />
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={handleSubmit}
            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Mark done
          </button>
        </div>
      ) : null}

      {canBeReviewed ? (
        <div className="mt-3 space-y-2 border-t border-gray-100 pt-3">
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What is wrong? (needed to send it back)"
            aria-label="Reason"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => { setError(''); onReview(task._id, { action: 'accept' }); }}
              className="rounded-lg bg-success-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Accept
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleFlag}
              className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50"
            >
              Send back
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-2 text-sm text-danger-600">{error}</p> : null}

      {task.history?.length ? (
        <>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="mt-3 text-xs font-medium text-gray-500 underline"
          >
            {showHistory ? 'Hide history' : 'History'}
          </button>
          {/* Rendered only when opened, not `hidden`: the hidden attribute
              takes it out of the accessibility tree entirely, so a screen
              reader could not reach it either way — an unmounted node is at
              least honest about that. */}
          {showHistory ? <TaskHistory history={task.history} /> : null}
        </>
      ) : null}
    </div>
  );
}

export default function TaskList({ tasks = [], canReview = false, onSubmit, onReview, busyId = null }) {
  if (!tasks.length) {
    return <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">Nothing due today.</p>;
  }
  return (
    <div className="space-y-3">
      {tasks.map((t) => (
        <TaskCard
          key={t._id}
          task={t}
          canReview={canReview}
          onSubmit={onSubmit}
          onReview={onReview}
          busy={busyId === t._id}
        />
      ))}
    </div>
  );
}
