import { useState } from 'react';
import TaskHistory from './TaskHistory.jsx';
import PhotoPicker from './PhotoPicker.jsx';

/**
 * The day's jobs.
 *
 * A job is not a checklist tick: it is assigned to someone, handed in with
 * proof, and can be sent back. `canReview` is the owner/manager view — the
 * server enforces the same split on the route, so this only decides what the
 * UI offers.
 */

const ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];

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

/**
 * Change an unfinished task.
 *
 * Only offered while the work has NOT been handed in. Editing after submission
 * would rewrite what the record says was ASKED for, after somebody already did
 * it — sending it back is the way to change a finished job, and that leaves a
 * trail. A sent-back task is editable again on purpose: the ask itself may
 * have been the problem.
 */
function TaskEditor({ task, people, onEdit, onClose }) {
  const [title, setTitle] = useState(task.title || '');
  const [details, setDetails] = useState(task.details || '');
  const [dueYmd, setDueYmd] = useState(task.dueYmd || '');
  const [dueTime, setDueTime] = useState(task.dueTime || '');
  const [proof, setProof] = useState(task.proof || 'none');
  const [who, setWho] = useState(
    task.assignee?.kind === 'staff' ? `staff:${task.assignee.staffId}` : `role:${task.assignee?.role || 'kitchen'}`,
  );
  const [error, setError] = useState('');

  const save = () => {
    if (!title.trim()) return setError('Give this task a title.');
    if (!dueYmd) return setError('Choose a day this is due.');
    const [kind, value] = who.split(':');
    setError('');
    onEdit(task._id, {
      title: title.trim(),
      details: details.trim(),
      dueYmd,
      dueTime,
      proof,
      assignee: kind === 'staff' ? { kind: 'staff', staffId: value } : { kind: 'role', role: value },
    });
    onClose();
  };

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
      <div>
        <label htmlFor={`edit-title-${task._id}`} className="block text-xs font-medium text-gray-700">What needs doing?</label>
        <input
          id={`edit-title-${task._id}`} type="text" value={title} onChange={(e) => setTitle(e.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label htmlFor={`edit-details-${task._id}`} className="block text-xs font-medium text-gray-700">Any detail</label>
        <textarea
          id={`edit-details-${task._id}`} rows={2} value={details} onChange={(e) => setDetails(e.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label htmlFor={`edit-who-${task._id}`} className="block text-xs font-medium text-gray-700">Who is it for?</label>
        <select
          id={`edit-who-${task._id}`} value={who} onChange={(e) => setWho(e.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        >
          <optgroup label="A role">
            {ROLES.map((r) => <option key={r} value={`role:${r}`}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>)}
          </optgroup>
          {people.length ? (
            <optgroup label="A person">
              {people.map((p) => <option key={p._id} value={`staff:${p._id}`}>{p.name || '(unnamed)'}</option>)}
            </optgroup>
          ) : null}
        </select>
      </div>
      <div className="flex gap-3">
        <div className="flex-1">
          <label htmlFor={`edit-due-${task._id}`} className="block text-xs font-medium text-gray-700">Due</label>
          <input
            id={`edit-due-${task._id}`} type="date" value={dueYmd} onChange={(e) => setDueYmd(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex-1">
          <label htmlFor={`edit-time-${task._id}`} className="block text-xs font-medium text-gray-700">By</label>
          <input
            id={`edit-time-${task._id}`} type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex-1">
          <label htmlFor={`edit-proof-${task._id}`} className="block text-xs font-medium text-gray-700">Proof</label>
          <select
            id={`edit-proof-${task._id}`} value={proof} onChange={(e) => setProof(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          >
            <option value="none">Just a tick</option>
            <option value="note">A written note</option>
            <option value="photo">A photo</option>
          </select>
        </div>
      </div>
      {error ? <p role="alert" className="text-sm text-danger-600">{error}</p> : null}
      <div className="flex gap-2">
        <button type="button" onClick={save} className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white">
          Save changes
        </button>
        <button type="button" onClick={onClose} className="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700">
          Cancel
        </button>
      </div>
    </div>
  );
}

function TaskCard({ task, canReview, onSubmit, onReview, onEdit, people, busy }) {
  const [note, setNote] = useState('');
  const [photoFiles, setPhotoFiles] = useState([]);
  const [reason, setReason] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');

  const status = STATUS_STYLE[task.status] || STATUS_STYLE.open;
  // A sent-back task is actionable again — that is the whole point of a flag
  // being a transition rather than an ending.
  // No onSubmit = a viewing/reviewing screen (the staff app's Team tab): no doing-the-job controls, and no photo picker.
  const canSubmit = Boolean(onSubmit) && (task.status === 'open' || task.status === 'flagged');
  const canBeReviewed = canReview && task.status === 'submitted';
  // Same rule the server enforces: unfinished work only.
  const canBeEdited = Boolean(onEdit) && (task.status === 'open' || task.status === 'flagged');

  const handleSubmit = () => {
    // Mirrors the server's own refusal, so the person is told before a round
    // trip rather than after one.
    if (task.proof === 'photo' && !photoFiles.length) return setError('This task needs a photo.');
    if (task.proof === 'note' && !note.trim()) return setError('This task needs a note.');
    setError('');
    onSubmit(task._id, { note: note.trim(), photoFiles });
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
          {task.photoUrls.map((url, i) => (
            <a key={url} href={url} target="_blank" rel="noreferrer" className="text-xs text-primary-600 underline">
              View photo{task.photoUrls.length > 1 ? ` ${i + 1}` : ''}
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
            <PhotoPicker files={photoFiles} onChange={setPhotoFiles} disabled={busy} />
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

      {canBeEdited && !editing ? (
        <button type="button" onClick={() => setEditing(true)} className="mt-3 mr-3 text-xs font-medium text-primary-600 underline">
          Edit
        </button>
      ) : null}

      {editing ? (
        <TaskEditor task={task} people={people} onEdit={onEdit} onClose={() => setEditing(false)} />
      ) : null}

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

export default function TaskList({ tasks = [], canReview = false, onSubmit, onReview, onEdit = null, people = [], busyId = null }) {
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
          onEdit={onEdit}
          people={people}
          busy={busyId === t._id}
        />
      ))}
    </div>
  );
}
