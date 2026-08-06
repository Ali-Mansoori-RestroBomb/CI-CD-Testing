import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { MODULES } from '../../config/modules.js';

/**
 * Per-member module access (#28).
 *
 * "Full role access" is the default and stays the default — a member with no
 * ticks behaves exactly as they always have. Ticking boxes only ever NARROWS
 * them, never widens: their role is still enforced on every request, so a tick
 * cannot hand out something the role never had.
 *
 * Saving revokes the member's sessions, so a narrowing takes effect on their
 * next sign-in rather than whenever their token happens to expire.
 */
export default function StaffAccessEditor({ restaurantId, member, onSaved, onCancel }) {
  const [picked, setPicked] = useState(() => [...(member.permissions || [])]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const restricted = picked.length > 0;
  const toggle = (key) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));

  const save = async (permissions) => {
    setSaving(true);
    setError('');
    try {
      await axios.patch(`/restaurants/${restaurantId}/staff/${member._id}/permissions`, { permissions });
      onSaved?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save access');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
      <h4 className="text-sm font-semibold text-gray-900">
        Access for {member.name || member.email}
      </h4>
      <p className="mt-1 text-xs text-gray-500">
        Leave everything unticked to give them their role&rsquo;s normal access.
        Ticking boxes limits them to just those areas.
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {MODULES.map((m) => (
          <label key={m.key} className="flex items-start gap-2 rounded-lg border border-gray-200 bg-white p-2.5">
            <input
              type="checkbox"
              checked={picked.includes(m.key)}
              onChange={() => toggle(m.key)}
              className="mt-0.5 h-4 w-4 accent-orange-500"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-gray-800">{m.label}</span>
              <span className="block text-xs text-gray-500">{m.hint}</span>
            </span>
          </label>
        ))}
      </div>

      <p className="mt-2 text-xs text-gray-500">
        {restricted
          ? `Limited to ${picked.length} area${picked.length === 1 ? '' : 's'}. They will be signed out and must log in again.`
          : 'Full access for their role.'}
      </p>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => save(picked)}
          disabled={saving}
          className="min-h-[40px] rounded-lg bg-gray-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Save access'}
        </button>
        {(member.permissions || []).length > 0 && (
          <button
            type="button"
            onClick={() => save(null)}
            disabled={saving}
            className="min-h-[40px] rounded-lg border border-gray-300 px-4 text-sm text-gray-700 disabled:opacity-40"
          >
            Restore full access
          </button>
        )}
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
