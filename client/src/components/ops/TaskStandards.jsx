import { useState, useEffect, useCallback } from 'react';
import { listOpsTaskTemplates, saveOpsTaskTemplate, deleteOpsTaskTemplate } from '../../api/ops.js';
import { listStaffNames } from '../../api/staff.js';
import RecurrenceEditor from './RecurrenceEditor.jsx';

/**
 * Repeating jobs — the recurring half of assigned tasks.
 *
 * A standard is a DEFINITION; the server materialises one real task per due
 * date from it, and that instance carries the whole lifecycle (assigned,
 * notified, photo, reviewed, flagged). This screen is where a standard is
 * written; the Tasks tab is where its instances are done.
 *
 * Deliberately separate from the daily checklist above it. A checklist item is
 * tick-and-move-on; a repeating job is somebody's name, a proof and a review.
 */

const ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The recurrence in English. "weekly / [0]" tells an owner nothing. */
export function recurrenceInWords(r) {
  if (!r) return 'Every day';
  if (r.kind === 'daily') return 'Every day';
  if (r.kind === 'weekly') {
    const days = (r.daysOfWeek || []).map((d) => DAYS[d]).filter(Boolean);
    return days.length ? `Every ${days.join(', ')}` : 'Weekly — no day chosen yet';
  }
  if (r.kind === 'monthly') {
    const dates = r.daysOfMonth || [];
    return dates.length ? `On the ${dates.join(', ')} of each month` : 'Monthly — no date chosen yet';
  }
  if (r.kind === 'interval') {
    const n = Number(r.everyNDays);
    return n > 0 ? `Every ${n} day${n === 1 ? '' : 's'}` : 'Every few days — not set yet';
  }
  return 'Every day';
}

function assigneeInWords(a, staff) {
  if (a?.kind === 'staff') {
    const p = staff.find((s) => String(s._id) === String(a.staffId));
    return p ? p.name : 'A team member';
  }
  if (a?.role) return a.role.charAt(0).toUpperCase() + a.role.slice(1);
  return 'Anyone';
}

const PROOF_LABEL = { none: 'Just a tick', note: 'A written note', photo: 'A photo' };

const blank = () => ({
  title: '', details: '', who: 'role:kitchen', proof: 'none', dueTime: '',
  recurrence: { kind: 'daily' },
});

export default function TaskStandards({ restaurantId }) {
  const [templates, setTemplates] = useState([]);
  const [staff, setStaff] = useState([]);
  const [editingId, setEditingId] = useState(null);   // null = closed, '' = new
  const [form, setForm] = useState(blank);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!restaurantId) return;
    listOpsTaskTemplates(restaurantId)
      .then((d) => setTemplates(d?.templates || []))
      .catch(() => setTemplates([]));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!restaurantId) return;
    // Raw axios response — this helper does NOT unwrap .data. Reading it as an
    // array is what silently emptied the person list on the Tasks tab once.
    listStaffNames(restaurantId)
      .then(({ data }) => setStaff(Array.isArray(data) ? data : []))
      .catch(() => setStaff([]));
  }, [restaurantId]);

  const openNew = () => { setForm(blank()); setEditingId(''); setError(''); };

  const openEdit = (t) => {
    setForm({
      title: t.title || '',
      details: t.details || '',
      who: t.assignee?.kind === 'staff' ? `staff:${t.assignee.staffId}` : `role:${t.assignee?.role || 'kitchen'}`,
      proof: t.proof || 'none',
      dueTime: t.dueTime || '',
      recurrence: t.recurrence || { kind: 'daily' },
    });
    setEditingId(t._id);
    setError('');
  };

  const save = () => {
    if (!form.title.trim()) return setError('Give this standard a title.');
    const r = form.recurrence || {};
    // Mirrors the server's own refusal, so the owner is told before a round
    // trip. A weekly rule with no day matches NO day — the standard would sit
    // there looking configured and never once produce a task.
    if (r.kind === 'weekly' && !(r.daysOfWeek || []).length) return setError('Pick at least one day of the week.');
    if (r.kind === 'monthly' && !(r.daysOfMonth || []).length) return setError('Pick at least one day of the month.');
    if (r.kind === 'interval' && !(Number(r.everyNDays) > 0)) return setError('Say how many days apart this repeats.');

    const [kind, value] = form.who.split(':');
    setBusy(true);
    setError('');
    saveOpsTaskTemplate(restaurantId, {
      title: form.title.trim(),
      details: form.details.trim(),
      assignee: kind === 'staff' ? { kind: 'staff', staffId: value } : { kind: 'role', role: value },
      proof: form.proof,
      dueTime: form.dueTime,
      recurrence: r,
    }, editingId || undefined)
      .then(() => { setEditingId(null); load(); })
      .catch((err) => setError(err?.response?.data?.error || 'Could not save that standard.'))
      .finally(() => setBusy(false));
  };

  const remove = (t) => {
    setBusy(true);
    deleteOpsTaskTemplate(restaurantId, t._id)
      .then(load)
      .catch((err) => setError(err?.response?.data?.error || 'Could not remove that standard.'))
      .finally(() => setBusy(false));
  };

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  return (
    <section className="mt-6 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-gray-900">Repeating jobs</h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Work that comes back on a schedule and needs a name against it — not a checklist tick.
          </p>
        </div>
        {editingId === null && (
          <button type="button" onClick={openNew} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white">
            New repeating job
          </button>
        )}
      </div>

      {editingId !== null && (
        <div className="mt-4 space-y-3 rounded-lg border border-gray-200 p-4">
          <div>
            <label htmlFor="ts-title" className="block text-sm font-medium text-gray-700">What needs doing?</label>
            <input
              id="ts-title" type="text" value={form.title} onChange={(e) => set({ title: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-gray-500">Short and specific — &ldquo;Deep clean the fryer&rdquo;.</p>
          </div>

          <div>
            <label htmlFor="ts-details" className="block text-sm font-medium text-gray-700">Any detail (optional)</label>
            <textarea
              id="ts-details" rows={2} value={form.details} onChange={(e) => set({ details: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="ts-who" className="block text-sm font-medium text-gray-700">Who is it for?</label>
            <select
              id="ts-who" value={form.who} onChange={(e) => set({ who: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            >
              <optgroup label="A role">
                {ROLES.map((r) => <option key={r} value={`role:${r}`}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>)}
              </optgroup>
              {staff.length ? (
                <optgroup label="A person">
                  {staff.map((p) => <option key={p._id} value={`staff:${p._id}`}>{p.name || '(unnamed)'}</option>)}
                </optgroup>
              ) : null}
            </select>
            <p className="mt-1 text-xs text-gray-500">A role reaches everyone who holds it. A person is told directly, and only them.</p>
          </div>

          <div>
            <span className="block text-sm font-medium text-gray-700">How often?</span>
            <div className="mt-1">
              <RecurrenceEditor value={form.recurrence} onChange={(recurrence) => set({ recurrence })} />
            </div>
            <p className="mt-1 text-xs text-gray-500">
              Which days it appears. Every day unless you narrow it.
            </p>
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <label htmlFor="ts-time" className="block text-sm font-medium text-gray-700">By (optional)</label>
              <input
                id="ts-time" type="time" value={form.dueTime} onChange={(e) => set({ dueTime: e.target.value })}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-gray-500">Used to say whether it was handed in on time.</p>
            </div>
            <div className="flex-1">
              <label htmlFor="ts-proof" className="block text-sm font-medium text-gray-700">What proof do you want back?</label>
              <select
                id="ts-proof" value={form.proof} onChange={(e) => set({ proof: e.target.value })}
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
            <button
              type="button" disabled={busy} onClick={save}
              className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Save standard
            </button>
            <button
              type="button" onClick={() => { setEditingId(null); setError(''); }}
              className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-semibold text-gray-700"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {editingId === null && error ? <p role="alert" className="mt-3 text-sm text-danger-600">{error}</p> : null}

      <div className="mt-4">
        {templates.length ? (
          <ul className="divide-y divide-gray-100">
            {templates.map((t) => (
              <li key={t._id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium text-gray-900">{t.title}</p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {recurrenceInWords(t.recurrence)}
                    {t.dueTime ? ` · by ${t.dueTime}` : ''}
                    {' · '}{assigneeInWords(t.assignee, staff)}
                    {' · '}{PROOF_LABEL[t.proof] || 'Just a tick'}
                  </p>
                </div>
                <div className="flex shrink-0 gap-3">
                  <button type="button" onClick={() => openEdit(t)} className="text-xs font-medium text-primary-600 underline">
                    Edit
                  </button>
                  <button type="button" disabled={busy} onClick={() => remove(t)} className="text-xs font-medium text-gray-500 underline disabled:opacity-50">
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
            No repeating jobs yet. A daily checklist covers routine ticks; this is for work that needs a name and proof.
          </p>
        )}
      </div>
    </section>
  );
}
