import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { MODULES, levelFor } from '../../config/modules.js';

/**
 * Per-member module access (#28).
 *
 * "Full role access" is the default and stays the default — a member with no
 * ticks behaves exactly as they always have. Choosing levels only ever NARROWS
 * them, never widens: their role is still enforced on every request, so a tick
 * cannot hand out something the role never had.
 *
 * Three levels per area, plus optional extras:
 *   None       cannot open it at all
 *   View only  can look, cannot change anything
 *   Full       read and write
 *
 * On View only, specific write powers can be handed back one at a time
 * ("can settle bills but not punch new orders"). Every one of those maps to a
 * real route — a tick that enforced nothing would be worse than no tick, since
 * the owner would believe they had restricted something they had not.
 *
 * Saving revokes the member's sessions, so a narrowing takes effect on their
 * next sign-in rather than whenever their token happens to expire.
 */

const LEVELS = [
  { value: 'none', label: 'None' },
  { value: 'view', label: 'View only' },
  { value: 'full', label: 'Full' },
];

export default function StaffAccessEditor({ restaurantId, member, onSaved, onCancel }) {
  const [picked, setPicked] = useState(() => [...(member.permissions || [])]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const restricted = picked.length > 0;

  const setLevel = (mod, level) => setPicked((prev) => {
    // Drop everything for this module, then add back what the level implies.
    const rest = prev.filter((p) => p !== mod.key && !p.startsWith(`${mod.key}:`));
    if (level === 'full') return [...rest, mod.key];
    if (level === 'view') return [...rest, `${mod.key}:view`];
    return rest;
  });

  const toggleAction = (mod, actionKey) => setPicked((prev) => {
    const key = `${mod.key}:${actionKey}`;
    return prev.includes(key) ? prev.filter((p) => p !== key) : [...prev, key];
  });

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
        Leave everything on <span className="font-medium">None</span> to give them
        their role&rsquo;s normal access. Setting any area limits them to what you choose here.
      </p>

      <div className="mt-3 space-y-2">
        {MODULES.map((m) => {
          const level = levelFor(picked, m.key);
          return (
            <div key={m.key} className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-gray-800">{m.label}</span>
                  <span className="block text-xs text-gray-500">{m.hint}</span>
                </span>
                <div role="group" aria-label={`${m.label} access level`} className="flex shrink-0 overflow-hidden rounded-lg border border-gray-300">
                  {LEVELS.map((lv) => (
                    <button
                      key={lv.value}
                      type="button"
                      aria-pressed={level === lv.value}
                      onClick={() => setLevel(m, lv.value)}
                      className={`min-h-[34px] px-3 text-xs font-semibold ${
                        level === lv.value ? 'bg-gray-900 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      {lv.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Extra write powers, only meaningful on top of View only. */}
              {level === 'view' && (m.actions || []).length > 0 && (
                <div className="mt-2 border-t border-gray-100 pt-2">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    Also allow
                  </p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {m.actions.map((a) => (
                      <label key={a.key} className="flex items-center gap-2 text-xs text-gray-700">
                        <input
                          type="checkbox"
                          checked={picked.includes(`${m.key}:${a.key}`)}
                          onChange={() => toggleAction(m, a.key)}
                          className="h-4 w-4 accent-orange-500"
                        />
                        {a.label}
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <p className="mt-2 text-xs text-gray-500">
        {restricted
          ? 'Limited access. They will be signed out and must log in again.'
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
