import { useMemo, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import ModuleAccessPicker from './ModuleAccessPicker.jsx';
import { permissionsForRole } from '../../config/roleMatrix.js';

/**
 * Per-member module access (#28).
 *
 * "Full role access" is the default and stays the default — a member with no
 * ticks behaves exactly as they always have. Choosing levels only ever NARROWS
 * them, never widens: their role is still enforced on every request, so a tick
 * cannot hand out something the role never had.
 *
 * Three levels per area:
 *   None    cannot open it at all
 *   Choose  pick exactly what they may do
 *   Full    everything in the area
 *
 * Under Choose, opening the area is implicit and the ticks add powers on top.
 * A member who could settle a bill but not load the orders screen would just
 * see a page of 403s, so "can view" is never something to get wrong.
 *
 * Every power offered maps to a route that genuinely exists. A tick that
 * enforced nothing would be worse than no tick — the owner would believe they
 * had restricted something they had not.
 *
 * Saving revokes the member's sessions, so a narrowing takes effect on their
 * next sign-in rather than whenever their token happens to expire.
 */

export default function StaffAccessEditor({ restaurantId, member, onSaved, onCancel }) {
  // What this member can do RIGHT NOW. With no override that is whatever their
  // role grants — shown selected, not as a row of Nones implying they can do
  // nothing. The role's real access is derived from the route files, so this
  // screen cannot claim something the server would refuse.
  const roleDefault = useMemo(() => permissionsForRole(member.role), [member.role]);
  const hasOverride = (member.permissions || []).length > 0;
  const [picked, setPicked] = useState(() =>
    hasOverride ? [...member.permissions] : roleDefault
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const same = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
  const isRoleDefault = same(picked, roleDefault);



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
        Showing what a <span className="font-medium">{member.role}</span> can do today
        {hasOverride ? ', as set for this member' : ''}. Change any area to give this
        person something different from the rest of their role.
      </p>

      <div className="mt-3">
        <ModuleAccessPicker value={picked} onChange={setPicked} />
      </div>

      <p className="mt-2 text-xs text-gray-500">
        {isRoleDefault
          ? `Matches the ${member.role} role — nothing special set for this person.`
          : 'Different from their role. Saving signs them out; they must log in again.'}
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
        {hasOverride && (
          <button
            type="button"
            onClick={() => save(null)}
            disabled={saving}
            className="min-h-[40px] rounded-lg border border-gray-300 px-4 text-sm text-gray-700 disabled:opacity-40"
          >
            Reset to {member.role} default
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
