import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import ModuleAccessPicker from './ModuleAccessPicker.jsx';

/**
 * Build and manage named role presets (#28) — "Floor Captain", "Evening Cashier".
 *
 * A preset needs a BASE ROLE underneath. Module permissions only ever restrict,
 * never grant: every route still runs its own role gate, so a preset with no
 * role beneath it would silently do nothing. Stating it plainly beats letting
 * an owner wonder why their ticks had no effect.
 *
 * Members LINK to a preset rather than copying it, so editing one moves everyone
 * on it — and signs them out so the change takes effect.
 */
export default function CustomRoleManager({ restaurantId, roleOptions, onChanged }) {
  const [roles, setRoles] = useState([]);
  const [editing, setEditing] = useState(null);   // role object, or 'new'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/custom-roles`);
      setRoles(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load roles');
    }
  };
  useEffect(() => { if (restaurantId) load(); }, [restaurantId]);   // eslint-disable-line react-hooks/exhaustive-deps

  // From scratch is the default: it is what "create my own role" means, and it
  // grants nothing until areas are ticked.
  const blank = { name: '', baseRole: 'custom', permissions: [] };

  const save = async () => {
    if (!editing?.name?.trim()) { setError('Give the role a name'); return; }
    if (editing.baseRole === 'custom' && editing.permissions.length === 0) {
      setError('A from-scratch role grants nothing until you give it at least one area');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = {
        name: editing.name.trim(),
        baseRole: editing.baseRole,
        permissions: editing.permissions,
      };
      if (editing._id) await axios.patch(`/restaurants/${restaurantId}/custom-roles/${editing._id}`, body);
      else await axios.post(`/restaurants/${restaurantId}/custom-roles`, body);
      setEditing(null);
      await load();
      onChanged?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save role');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (role) => {
    if (!window.confirm(`Delete the "${role.name}" role?`)) return;
    setError('');
    try {
      await axios.delete(`/restaurants/${restaurantId}/custom-roles/${role._id}`);
      await load();
      onChanged?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not delete role');
    }
  };

  const field = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm';

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">Custom roles</h3>
          <p className="text-xs text-gray-500">
            Build your own role once, then pick it when adding or editing a team member.
          </p>
        </div>
        {!editing && (
          <button
            type="button"
            onClick={() => setEditing({ ...blank })}
            className="min-h-[38px] rounded-lg bg-orange-500 px-3 text-sm font-semibold text-white"
          >
            + New role
          </button>
        )}
      </div>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {!editing && (
        <div className="mt-3">
          {roles.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 px-3 py-4 text-center text-sm text-gray-500">
              No custom roles yet. The built-in roles still work as they always have.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
              {roles.map((r) => (
                <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-gray-800">{r.name}</span>
                    <span className="block text-xs text-gray-500">
                      {r.baseRole === 'custom' ? 'Built from scratch' : `Based on ${r.baseRole}`} · {r.permissions?.length || 0} area
                      {(r.permissions?.length || 0) === 1 ? '' : 's'} set
                      {r.memberCount ? ` · ${r.memberCount} member${r.memberCount === 1 ? '' : 's'}` : ''}
                    </span>
                  </span>
                  <span className="flex shrink-0 gap-3">
                    <button type="button" onClick={() => setEditing({ ...r })} className="text-xs text-blue-600 hover:underline">
                      Edit
                    </button>
                    <button type="button" onClick={() => remove(r)} className="text-xs text-red-600 hover:underline">
                      Delete
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {editing && (
        <div className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Role name</span>
              <input
                aria-label="Role name"
                value={editing.name}
                onChange={(e) => setEditing((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Floor Captain"
                className={field}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Based on</span>
              <select
                aria-label="Based on"
                value={editing.baseRole}
                onChange={(e) => setEditing((p) => ({ ...p, baseRole: e.target.value }))}
                className={field}
              >
                <option value="custom">Nothing — build from scratch</option>
                <optgroup label="Start from a built-in role">
                  {roleOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </optgroup>
              </select>
            </label>
          </div>
          {editing.baseRole === 'custom' ? (
            <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-900">
              Built from scratch: this role gets <span className="font-semibold">only</span> what
              you tick below and nothing else. Anything left on None is refused.
              Owner-only screens stay owner-only.
            </p>
          ) : (
            <p className="text-xs text-gray-500">
              Starting from a built-in role narrows it — it cannot hand out more than
              that role already had. Pick the closest one, then trim below.
            </p>
          )}

          <ModuleAccessPicker
            value={editing.permissions}
            onChange={(next) => setEditing((p) => ({ ...p, permissions: next }))}
          />

          {editing._id && editing.memberCount > 0 && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {editing.memberCount} member{editing.memberCount === 1 ? '' : 's'} use this role.
              Saving signs them out so the change takes effect.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="min-h-[40px] rounded-lg bg-gray-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
            >
              {busy ? 'Saving…' : editing._id ? 'Save role' : 'Create role'}
            </button>
            <button
              type="button"
              onClick={() => { setEditing(null); setError(''); }}
              disabled={busy}
              className="min-h-[40px] rounded-lg px-4 text-sm text-gray-500"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
