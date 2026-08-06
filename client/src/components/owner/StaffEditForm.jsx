import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

/**
 * Edit a team member (#28 companion): display name, role, password reset.
 *
 * Email is shown but NOT editable — it is the login identity, and changing it
 * silently would lock the member out with no indication of which address now
 * works. Removing and re-adding is the honest path if it must change.
 *
 * A role change or password reset signs the member out: the role is baked into
 * their token, so without that a demoted member keeps their old powers until it
 * expires.
 */
export default function StaffEditForm({ restaurantId, member, roleOptions, customRoles = [], onSaved, onCancel }) {
  const [name, setName] = useState(member.name || '');
  const [role, setRole] = useState(member.role);
  // A member is either on a built-in role or on a custom preset — never both,
  // since the preset dictates the base role.
  const [customRoleId, setCustomRoleId] = useState(member.customRoleId || '');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const willSignOut = role !== member.role || password.length > 0
    || String(customRoleId || '') !== String(member.customRoleId || '');

  const save = async () => {
    if (password && password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await axios.patch(`/restaurants/${restaurantId}/staff/${member._id}`, {
        name: name.trim(),
        // null clears a preset link; the plain role then applies.
        customRoleId: customRoleId || null,
        ...(customRoleId ? {} : { role }),
        ...(password ? { password } : {}),
      });
      onSaved?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm';

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
      <h4 className="text-sm font-semibold text-gray-900">Edit {member.email}</h4>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-600">Name</span>
          <input
            aria-label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Display name"
            className={field}
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-600">Role</span>
          <select
            aria-label="Role"
            value={customRoleId ? `custom:${customRoleId}` : role}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith('custom:')) setCustomRoleId(v.slice(7));
              else { setCustomRoleId(''); setRole(v); }
            }}
            className={field}
          >
            <optgroup label="Built-in roles">
              {roleOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </optgroup>
            {customRoles.length > 0 && (
              <optgroup label="Custom roles">
                {customRoles.map((r) => (
                  <option key={r._id} value={`custom:${r._id}`}>{r.name}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-600">New password</span>
          <input
            aria-label="New password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Leave blank to keep"
            autoComplete="new-password"
            className={field}
          />
        </label>
      </div>

      <p className="mt-2 text-xs text-gray-500">
        Email cannot be changed — it is how they sign in.
        {customRoleId && ' A custom role sets both the base role and the access, so the Access panel is not used.'}
        {willSignOut && ' Saving this signs them out; they must log in again.'}
      </p>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="min-h-[40px] rounded-lg bg-gray-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="min-h-[40px] rounded-lg px-4 text-sm text-gray-500"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
