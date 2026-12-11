import { MODULES, ALL_PERMISSION_KEYS, levelFor } from '../../config/modules.js';
import { GROUP_MODULES, ALL_GROUP_PERMISSION_KEYS } from '../../config/groupModules.js';

/**
 * The None / Choose / Full grid, shared by the per-member Access panel and the
 * custom-role builder (#28) so both offer exactly the same powers.
 *
 * Under Choose, opening the area is implicit and the ticks add powers on top.
 * A member who could settle a bill but not load the orders screen would just
 * see a page of 403s, so "can view" is never something to get wrong.
 *
 * Every power offered maps to a route that genuinely exists. A tick that
 * enforced nothing would be worse than no tick — the owner would believe they
 * had restricted something they had not.
 *
 * `scope="group"` swaps in the chain-console module list (GROUP_MODULES) so
 * the same grid can seed a chain executive's permissions on the superadmin
 * screen. `levelFor` is generic over the permission-key convention, so it
 * needs no change to serve either list.
 *
 * @param value    string[] permission keys
 * @param onChange (next: string[]) => void
 * @param scope    'restaurant' (default) | 'group'
 */

const LEVELS = [
  { value: 'none', label: 'None' },
  { value: 'choose', label: 'Choose' },
  { value: 'full', label: 'Full' },
];

/**
 * A key that is declared but governs no route yet. It stays in the config —
 * removing it would make its module's own routes unresolvable, and re-adding
 * it later would silently widen every existing wholesale grant — but offering
 * it here would let an owner believe they granted something they did not.
 * `sanitizeGroupPermissions` refuses to store it either way.
 */
function ComingSoon() {
  return (
    <span className="rounded bg-gray-100 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
      Coming soon
    </span>
  );
}

export default function ModuleAccessPicker({ value, onChange, scope = 'restaurant' }) {
  const picked = Array.isArray(value) ? value : [];
  const isGroup = scope === 'group';
  const moduleList = isGroup ? GROUP_MODULES : MODULES;
  const validKeys = isGroup ? ALL_GROUP_PERMISSION_KEYS : ALL_PERMISSION_KEYS;

  /**
   * Not every module has a `:view` key. The chain's `branches` area
   * deliberately has none — its only power is entering a branch, and a
   * view-key governing no route would be a tick that enforces nothing.
   * Offering Choose there wrote `branches:view`, which the server then dropped
   * as invalid, so the selection silently saved as nothing at all.
   */
  const canChoose = (mod) => validKeys.includes(`${mod.key}:view`);

  const setLevel = (mod, level) => {
    // Drop everything for this module, then add back what the level implies.
    const rest = picked.filter((p) => p !== mod.key && !p.startsWith(`${mod.key}:`));
    if (level === 'full') return onChange([...rest, mod.key]);
    // Choose always carries :view — opening the area is the floor for every
    // other power, and without it the screen loads into a wall of 403s.
    if (level === 'choose') return onChange([...rest, `${mod.key}:view`]);
    return onChange(rest);
  };

  const toggleKey = (key) =>
    onChange(picked.includes(key) ? picked.filter((p) => p !== key) : [...picked, key]);

  return (
    <div className="space-y-2">
      {moduleList.map((m) => {
        const level = levelFor(picked, m.key);
        return (
          <div key={m.key} className="rounded-lg border border-gray-200 bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-gray-800">{m.label}</span>
                <span className="block text-xs text-gray-500">{m.hint}</span>
              </span>
              <div
                role="group"
                aria-label={`${m.label} access level`}
                className="flex shrink-0 overflow-hidden rounded-lg border border-gray-300"
              >
                {LEVELS.filter((lv) => lv.value !== 'choose' || canChoose(m)).map((lv) => (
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

            {level === 'choose' && (
              <div className="mt-2 space-y-2 border-t border-gray-100 pt-2">
                {/* The features inside the area. These are the path segments the
                    routes already use, so a tick maps to real endpoints rather
                    than a hand-written guess about what it covers. */}
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    Which parts
                  </p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {m.segments.map((sg) => (
                      <label
                        key={sg.key}
                        className={`flex items-center gap-2 text-xs ${
                          sg.comingSoon ? 'text-gray-400' : 'text-gray-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={!sg.comingSoon && picked.includes(`${m.key}:${sg.key}`)}
                          onChange={() => toggleKey(`${m.key}:${sg.key}`)}
                          disabled={!!sg.comingSoon}
                          className="h-4 w-4 accent-orange-500 disabled:cursor-not-allowed"
                        />
                        {sg.label}
                        {sg.comingSoon && <ComingSoon />}
                      </label>
                    ))}
                  </div>
                </div>

                {(m.actions || []).length > 0 && (
                  <div>
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                      Specific powers
                    </p>
                    <div className="grid gap-1 sm:grid-cols-2">
                      {m.actions.map((a) => (
                        <label
                          key={a.key}
                          className={`flex items-center gap-2 text-xs ${
                            a.comingSoon ? 'text-gray-400' : 'text-gray-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={!a.comingSoon && picked.includes(`${m.key}:${a.key}`)}
                            onChange={() => toggleKey(`${m.key}:${a.key}`)}
                            disabled={!!a.comingSoon}
                            className="h-4 w-4 accent-orange-500 disabled:cursor-not-allowed"
                          />
                          {a.label}
                          {a.comingSoon && <ComingSoon />}
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-gray-500">
                  Nothing ticked means they can open the area read-only.
                </p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
