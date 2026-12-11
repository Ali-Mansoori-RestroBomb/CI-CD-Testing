import { useState } from 'react';
import {
  createGroupOwner, updateGroupOwner, deactivateGroupOwner, reactivateGroupOwner, resetGroupOwnerPassword,
} from '../../api/group.js';

const LAST_OWNER = 'A chain needs at least one active owner. Add another owner first, or deactivate the chain.';
const EMPTY = { name: '', email: '', phone: '', title: '', password: '' };
const errorOf = (err, fallback) => (err?.response?.data?.code === 'LAST_OWNER' ? LAST_OWNER : err?.response?.data?.error || fallback);
const labelOf = (o) => o.name || o.email || o.phone;

/**
 * Superadmin: a chain's owners (spec 2026-10-04 §4.6). The only place an owner
 * is created, deactivated, reactivated or has their password reset.
 */
export default function GroupOwnersPanel({ groupId, owners, onChanged }) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetFor, setResetFor] = useState(null);
  const [resetValue, setResetValue] = useState('');
  const [notice, setNotice] = useState('');
  const [editFor, setEditFor] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY);

  const act = async (fn, fallback) => {
    setError(''); setNotice(''); setBusy(true);
    try { await fn(); onChanged(); return true; } catch (err) { setError(errorOf(err, fallback)); return false; } finally { setBusy(false); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (await act(() => createGroupOwner(groupId, form), 'Could not add the owner')) { setForm(EMPTY); setAdding(false); }
  };

  const saveReset = async (o) => {
    if (await act(() => resetGroupOwnerPassword(groupId, o._id, resetValue), 'Could not reset the password')) {
      setResetFor(null); setResetValue(''); setNotice('Password reset. Their other sessions were signed out.');
    }
  };

  const openEdit = (o) => {
    setEditFor(o._id); setResetFor(null);
    setEditForm({ name: o.name || '', title: o.title || '', email: o.email || '', phone: o.phone || '' });
  };

  const saveEdit = async (o) => {
    const { name, title, email, phone } = editForm;
    if (await act(() => updateGroupOwner(groupId, o._id, { name, title, email, phone }), 'Could not save the changes')) setEditFor(null);
  };

  const field = (key, label, type = 'text') => (
    <label className="block text-xs text-neutral-600">
      {label}
      <input aria-label={label} type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm" />
    </label>
  );

  return (
    <section className="mb-6">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-neutral-700">Owners ({owners?.length || 0})</h3>
        <button type="button" onClick={() => setAdding((v) => !v)} className="text-sm text-orange-600 hover:text-orange-700">Add owner</button>
      </div>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      {notice && <p className="mb-2 text-sm text-green-600">{notice}</p>}
      {adding && (
        <form onSubmit={submit} className="mb-3 grid grid-cols-2 gap-2 rounded-md border border-neutral-200 p-3">
          {field('name', 'Name')}
          {field('title', 'Title')}
          {field('email', 'Email', 'email')}
          {field('phone', 'Phone')}
          {field('password', 'Password', 'password')}
          <div className="col-span-2 flex justify-end">
            <button type="submit" disabled={busy} className="rounded-md bg-orange-500 px-3 py-1.5 text-sm text-white disabled:opacity-50">Create owner</button>
          </div>
        </form>
      )}
      <ul className="space-y-2">
        {(owners || []).map((o) => (
          <li key={o._id} className="rounded-md border border-neutral-200 px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{labelOf(o)}{!o.isActive && <span className="ml-2 text-xs text-neutral-500">Inactive</span>}</p>
                <p className="text-xs text-neutral-500">{o.title || 'Owner'} · {o.email || o.phone}</p>
              </div>
              <div className="flex gap-3 text-xs">
                <button type="button" aria-label={`Edit ${labelOf(o)}`} onClick={() => openEdit(o)} className="text-neutral-600 hover:text-neutral-900">Edit</button>
                <button type="button" aria-label={`Reset password for ${labelOf(o)}`} onClick={() => { setResetFor(o._id); setResetValue(''); setEditFor(null); }} className="text-neutral-600 hover:text-neutral-900">Reset password</button>
                {o.isActive ? (
                  <button type="button" aria-label={`Deactivate ${labelOf(o)}`} disabled={busy}
                    onClick={() => act(() => deactivateGroupOwner(groupId, o._id), 'Could not deactivate the owner')} className="text-red-600 hover:text-red-700">Deactivate</button>
                ) : (
                  <button type="button" aria-label={`Reactivate ${labelOf(o)}`} disabled={busy}
                    onClick={() => act(() => reactivateGroupOwner(groupId, o._id), 'Could not reactivate the owner')} className="text-green-700 hover:text-green-800">Reactivate</button>
                )}
              </div>
            </div>
            {editFor === o._id && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                {[['name', 'Name'], ['title', 'Title'], ['email', 'Email'], ['phone', 'Phone']].map(([key, label]) => (
                  <label key={key} className="block text-xs text-neutral-600">
                    {label}
                    <input aria-label={`${label} for ${labelOf(o)}`} value={editForm[key]}
                      onChange={(e) => setEditForm({ ...editForm, [key]: e.target.value })}
                      className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm" />
                  </label>
                ))}
                <div className="col-span-2 flex justify-end gap-2">
                  <button type="button" onClick={() => setEditFor(null)} className="text-xs text-neutral-600">Cancel</button>
                  <button type="button" aria-label={`Save changes for ${labelOf(o)}`} disabled={busy} onClick={() => saveEdit(o)}
                    className="rounded-md bg-orange-500 px-3 py-1 text-xs text-white disabled:opacity-50">Save changes</button>
                </div>
              </div>
            )}
            {resetFor === o._id && (
              <div className="mt-2 flex items-center gap-2">
                <input aria-label={`New password for ${labelOf(o)}`} type="password" minLength={8} value={resetValue}
                  onChange={(e) => setResetValue(e.target.value)} className="flex-1 rounded-md border border-neutral-300 bg-transparent px-2 py-1 text-sm" />
                <button type="button" aria-label={`Save password for ${labelOf(o)}`} disabled={busy} onClick={() => saveReset(o)}
                  className="rounded-md bg-orange-500 px-3 py-1 text-xs text-white disabled:opacity-50">Save</button>
              </div>
            )}
          </li>
        ))}
        {(!owners || owners.length === 0) && <li className="text-sm text-red-600">This chain has no owner — nobody can sign in to its console. Add one.</li>}
      </ul>
    </section>
  );
}
