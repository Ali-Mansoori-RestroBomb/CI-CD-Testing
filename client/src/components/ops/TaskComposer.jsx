import { useState } from 'react';

/**
 * Create a one-off job.
 *
 * Deliberately short: title, who, when, and what proof. A recurring standard
 * is a different form (the Build tab), because the two are different decisions
 * — "someone do this once" versus "this is how we run".
 *
 * Inline hints under each field, matching OpsBuilder: the last slice's review
 * found people could not tell what a field meant from its label alone.
 */

const ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];

const todayYmd = () => new Date().toLocaleDateString('en-CA'); // browser-local

export default function TaskComposer({ staff = [], onCreate, busy = false }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [who, setWho] = useState('role:kitchen');
  const [dueYmd, setDueYmd] = useState(todayYmd);
  const [dueTime, setDueTime] = useState('');
  const [proof, setProof] = useState('none');
  const [error, setError] = useState('');

  const reset = () => {
    setTitle(''); setDetails(''); setWho('role:kitchen');
    setDueYmd(todayYmd()); setDueTime(''); setProof('none'); setError('');
  };

  const submit = () => {
    if (!title.trim()) return setError('Give this task a title.');
    if (!dueYmd) return setError('Choose a day this is due.');
    const [kind, value] = who.split(':');
    setError('');
    onCreate({
      title: title.trim(),
      details: details.trim(),
      assignee: kind === 'staff' ? { kind: 'staff', staffId: value } : { kind: 'role', role: value },
      dueYmd,
      dueTime,
      proof,
    });
    reset();
    setOpen(false);
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mb-4 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white"
      >
        New task
      </button>
    );
  }

  return (
    <div className="mb-4 space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div>
        <label htmlFor="task-title" className="block text-sm font-medium text-gray-700">What needs doing?</label>
        <input
          id="task-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
        <p className="mt-1 text-xs text-gray-500">Short and specific — &ldquo;Fix the signage at the entrance&rdquo;.</p>
      </div>

      <div>
        <label htmlFor="task-details" className="block text-sm font-medium text-gray-700">Any detail (optional)</label>
        <textarea
          id="task-details" rows={2} value={details} onChange={(e) => setDetails(e.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
        <p className="mt-1 text-xs text-gray-500">Anything they would otherwise have to ask you about.</p>
      </div>

      <div>
        <label htmlFor="task-who" className="block text-sm font-medium text-gray-700">Who is it for?</label>
        <select
          id="task-who" value={who} onChange={(e) => setWho(e.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        >
          <optgroup label="A role">
            {ROLES.map((r) => (
              <option key={r} value={`role:${r}`}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>
            ))}
          </optgroup>
          {staff.length ? (
            <optgroup label="A person">
              {staff.map((s) => <option key={s._id} value={`staff:${s._id}`}>{s.name}</option>)}
            </optgroup>
          ) : null}
        </select>
        <p className="mt-1 text-xs text-gray-500">
          A role reaches everyone who holds it. A person is told directly, and only them.
        </p>
      </div>

      <div className="flex gap-3">
        <div className="flex-1">
          <label htmlFor="task-due" className="block text-sm font-medium text-gray-700">Due</label>
          <input
            id="task-due" type="date" value={dueYmd} onChange={(e) => setDueYmd(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex-1">
          <label htmlFor="task-time" className="block text-sm font-medium text-gray-700">By (optional)</label>
          <input
            id="task-time" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div>
        <label htmlFor="task-proof" className="block text-sm font-medium text-gray-700">What proof do you want back?</label>
        <select
          id="task-proof" value={proof} onChange={(e) => setProof(e.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        >
          <option value="none">Just a tick</option>
          <option value="note">A written note</option>
          <option value="photo">A photo</option>
        </select>
        <p className="mt-1 text-xs text-gray-500">A photo is what makes this checkable from anywhere.</p>
      </div>

      {error ? <p role="alert" className="text-sm text-danger-600">{error}</p> : null}

      <div className="flex gap-2">
        <button
          type="button" disabled={busy} onClick={submit}
          className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Assign it
        </button>
        <button
          type="button" onClick={() => { reset(); setOpen(false); }}
          className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-semibold text-gray-700"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
