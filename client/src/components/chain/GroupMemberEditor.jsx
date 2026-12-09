import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import ModuleAccessPicker from '../owner/ModuleAccessPicker.jsx';
import { accessAreas, canApproveExpenses } from './accessSummary.js';

const PRESETS = ['ceo', 'cfo', 'cmo', 'coo', 'rnd'];

const inputClass =
  'w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm';
const labelClass = 'block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1';

/**
 * Create or edit one chain executive.
 *
 * A preset only SEEDS the ticks. Once the admin has adjusted them, what is on
 * screen is what gets saved — so a later change to the preset never silently
 * rewrites somebody's access.
 */
export default function GroupMemberEditor({ groupId, branches, member, onSaved, onCancel, basePath, presets }) {
  const root = basePath || `/superadmin/groups/${groupId}`;
  const [form, setForm] = useState(() => ({
    name: member?.name || '',
    title: member?.title || '',
    email: member?.email || '',
    phone: member?.phone || '',
    password: '',
    preset: '',
  }));
  const [perms, setPerms] = useState(member?.permissions || []);
  const [grants, setGrants] = useState(member?.branches || []);
  // Open by default when editing somebody whose access already exists — an
  // owner opening an established executive almost certainly wants the detail.
  // Closed for a new member, where the preset is the expected path.
  const [showPicker, setShowPicker] = useState(() => Boolean(member && (member.permissions || []).length));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const grantFor = (rid) => grants.find((g) => String(g.restaurantId) === String(rid));

  const toggleBranch = (rid) =>
    setGrants((gs) =>
      grantFor(rid)
        ? gs.filter((g) => String(g.restaurantId) !== String(rid))
        : [...gs, { restaurantId: rid, role: 'custom', access: 'full', permissions: [] }]
    );

  const patchGrant = (rid, patch) =>
    setGrants((gs) =>
      gs.map((g) => (String(g.restaurantId) === String(rid) ? { ...g, ...patch } : g))
    );

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const body = { ...form, permissions: perms, branches: grants };
    if (!body.password) delete body.password;
    try {
      if (member) await axios.patch(`${root}/members/${member._id}`, body);
      else await axios.post(`${root}/members`, body);
      onSaved();
    } catch (err) {
      // 409 means the email or phone already signs somebody in elsewhere.
      // Shown inline, because a toast scrolls away before it is read.
      setError(err.response?.data?.error || 'Could not save that member.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={save}
      className="mt-4 rounded-md border border-neutral-200 dark:border-neutral-800 p-4 space-y-4"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>Name</label>
          <input required value={form.name} onChange={set('name')} aria-label="Name" className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Title</label>
          <input
            value={form.title}
            onChange={set('title')}
            placeholder="e.g. CFO"
            aria-label="Title"
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass}>Email</label>
          <input type="email" value={form.email} onChange={set('email')} aria-label="Email" className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Phone</label>
          <input value={form.phone} onChange={set('phone')} aria-label="Phone" className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Password</label>
          <input
            type="password"
            minLength={8}
            value={form.password}
            onChange={set('password')}
            placeholder={member ? 'Leave blank to keep password' : 'Password'}
            aria-label="Password"
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass}>Role preset</label>
          <select
            value={form.preset}
            aria-label="Role preset"
            onChange={(e) => {
              const key = e.target.value;
              setForm((f) => ({ ...f, preset: key }));
              if (!key) return;
              // Seeds the ticks; the admin can then adjust them freely.
              //
              // `presets` is supplied by the chain console, which already has
              // them from /group/members/meta. Without it this fell back to the
              // superadmin-only endpoint, which 403s for a chain owner — and
              // the .catch swallowed it, so choosing "CFO" did nothing at all
              // and said nothing about why.
              if (presets?.[key]) {
                setPerms(presets[key].permissions || []);
                return;
              }
              axios
                .get(`/superadmin/group-role-presets/${key}`)
                .then(({ data }) => { setPerms(data.permissions || []); })
                .catch(() => { setError('Could not load that preset. Set the ticks manually below.'); });
            }}
            className={inputClass}
          >
            <option value="">Start from a preset…</option>
            {PRESETS.map((p) => (
              <option key={p} value={p}>{p.toUpperCase()}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Progressive disclosure. The preset above already seeds a sensible tick
          list, and most owners will pick "CFO" and stop — so the 5-module grid
          starts folded, with a plain-English summary of what is actually
          granted. The full builder is one click away and unchanged; hiding it
          entirely would take away control, showing it always buries the
          decision that matters under a wall of checkboxes. */}
      <div className="rounded-md border border-neutral-200 dark:border-neutral-800">
        <button
          type="button"
          onClick={() => setShowPicker((v) => !v)}
          aria-expanded={showPicker}
          className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:hover:bg-neutral-800/50"
        >
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-neutral-700 dark:text-neutral-300">
              Chain console access
            </span>
            <span className="mt-0.5 block truncate text-xs text-neutral-500">
              {(() => {
                const areas = accessAreas(perms);
                if (!areas.length) return 'Nothing selected — they will see an empty console';
                const names = areas.map((a) => (a.full ? a.label : `${a.label} (part)`)).join(' · ');
                return canApproveExpenses(perms) ? `${names} · can approve expenses` : names;
              })()}
            </span>
          </span>
          <svg
            viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 text-neutral-400 transition-transform duration-200 ${showPicker ? 'rotate-180' : ''}`}
          >
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {showPicker && (
          <div className="border-t border-neutral-200 p-3 dark:border-neutral-800">
            <ModuleAccessPicker value={perms} onChange={setPerms} scope="group" />
          </div>
        )}
      </div>

      <div>
        <h5 className="text-sm font-semibold text-neutral-700 dark:text-neutral-300 mb-2">Branch access</h5>
        {branches.length === 0 && <p className="text-sm text-neutral-400">No branches attached to this chain yet.</p>}
        <div className="space-y-2">
          {branches.map((b) => {
            const rid = b.restaurantId?._id || b.restaurantId;
            const grant = grantFor(rid);
            return (
              <div key={String(rid)} className="rounded-md border border-neutral-200 dark:border-neutral-800 p-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!!grant}
                    onChange={() => toggleBranch(rid)}
                    className="h-4 w-4 accent-orange-500"
                  />
                  <span className="font-medium">{b.name || String(rid)}</span>
                </label>
                {grant && (
                  <div className="mt-3 ml-6 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={grant.role}
                        aria-label="Branch role"
                        onChange={(e) => patchGrant(rid, { role: e.target.value })}
                        className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-sm"
                      >
                        {['custom', 'manager', 'supervisor', 'cashier', 'captain', 'accountant', 'owner'].map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                      <select
                        value={grant.access}
                        aria-label="Branch access"
                        onChange={(e) => patchGrant(rid, { access: e.target.value })}
                        className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-sm"
                      >
                        <option value="full">Can make changes</option>
                        <option value="view">View only</option>
                      </select>
                    </div>
                    <ModuleAccessPicker
                      value={grant.permissions}
                      onChange={(next) => patchGrant(rid, { permissions: next })}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-2 text-sm rounded-md border border-neutral-300 dark:border-neutral-700"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="px-3 py-2 text-sm rounded-md bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
