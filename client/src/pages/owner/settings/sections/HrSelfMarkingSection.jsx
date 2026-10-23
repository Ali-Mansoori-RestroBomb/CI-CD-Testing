/**
 * HrSelfMarkingSection — HR self-marking (project B): switch tablet
 * self-marking on, set the geofence radius, pair/revoke counter tablets.
 *
 * Modelled on KdsScreensSection.jsx (the paired-device precedent): this
 * section owns the two settings fields, PairedKiosksList owns its own
 * fetch/poll/revoke state exactly as PairedScreensList does for kitchen
 * screens.
 *
 * NOT KioskSettingsSection.jsx — that file is the CUSTOMER kiosk (the PWA),
 * an unrelated feature that only shares a word with this one.
 *
 * Props: { restaurant, save, notify } — the SettingsContent shell's render
 * context. `save(patchBody)` PATCHes /restaurants/me then refetches; `notify`
 * is forwarded to PairedKiosksList for pair/revoke success and error toasts.
 */
import { useEffect, useState } from 'react';
import PairedKiosksList from '../../../../components/hr/PairedKiosksList.jsx';
import { useAuthStore } from '../../../../store/authStore.js';

const DEFAULT_FENCE = 10;
/** Mirrors HR_FENCE_MAX_METERS (server/src/controllers/restaurant.controller.js)
 *  and the schema's own `max`. Clamped here so the field cannot post a value
 *  the server will refuse; the server is still the one that enforces it. */
const MAX_FENCE = 200;
const DEFAULT_GRACE = 10;
/** Mirrors HR_GRACE_MAX_MINUTES in restaurant.controller.js. */
const MAX_GRACE = 60;

export default function HrSelfMarkingSection({ restaurant, save, notify }) {
  const role = useAuthStore((s) => s.user?.role);
  // Pairing/revoking a tablet is owner-only server-side (hr.routes.js: a
  // kiosk token is at least as sensitive as removing one) — the ENABLED
  // toggle and fence radius go through the general PATCH /restaurants/me,
  // which is owner-or-manager, so only PairedKiosksList's own actions are
  // gated on this.
  // The geofence radius is owner-only on the SERVER too (patchMe refuses a
  // change from anyone else), so the input is disabled rather than left to
  // fail on save. A UI-only gate would be theatre; a server-only one would
  // offer a manager a control that always errors.
  const isOwner = role === 'owner';
  const restaurantId = restaurant?._id;

  const stored = restaurant?.settings?.hrSelfMarking || {};
  const [enabled, setEnabled] = useState(!!stored.enabled);
  const [fenceMeters, setFenceMeters] = useState(stored.fenceMeters ?? DEFAULT_FENCE);
  const [graceMinutes, setGraceMinutes] = useState(stored.graceMinutes ?? DEFAULT_GRACE);
  const [savingGrace, setSavingGrace] = useState(false);
  const [savingEnabled, setSavingEnabled] = useState(false);
  const [savingFence, setSavingFence] = useState(false);

  // Re-sync local drafts when the restaurant doc refreshes from outside this
  // section (a refetch after another section's save, or this section's own
  // save resolving) — not on every keystroke in the fence field.
  useEffect(() => { setEnabled(!!stored.enabled); }, [stored.enabled]);
  useEffect(() => { setFenceMeters(stored.fenceMeters ?? DEFAULT_FENCE); }, [stored.fenceMeters]);
  useEffect(() => { setGraceMinutes(stored.graceMinutes ?? DEFAULT_GRACE); }, [stored.graceMinutes]);

  // restaurant.controller.js's patchMe does a SHALLOW merge of `settings`,
  // and `hrSelfMarking` has no per-field whitelist entry there that merges
  // its own keys onto what's stored (unlike e.g. `kitchen` or
  // `inventoryLock`) — so a save carrying only one field would silently drop
  // the other. Every save from here sends all three together.
  const storedGrace = stored.graceMinutes ?? DEFAULT_GRACE;
  const persist = (next) => save({ settings: { hrSelfMarking: next } });

  // `save` resolves false on failure and never rejects (SettingsContent).
  // `=== false` rather than falsiness, so a caller that hands us a stub
  // returning undefined is not read as a failed save.
  const toggleEnabled = async () => {
    const next = !enabled;
    setEnabled(next);            // optimistic
    setSavingEnabled(true);
    try {
      const ok = await persist({ enabled: next, fenceMeters: Number(fenceMeters) || DEFAULT_FENCE, graceMinutes: storedGrace });
      // REVERT. Without this the master switch deciding whether staff can
      // self-mark at all reads ON while the store is OFF until a remount —
      // and `refetch()` cannot fix it, because it only runs on success and a
      // document whose value never changed does not move the local draft.
      if (ok === false) setEnabled(!next);
    } finally {
      setSavingEnabled(false);
    }
  };

  const commitFence = async () => {
    const storedFence = stored.fenceMeters ?? DEFAULT_FENCE;
    const n = Math.min(MAX_FENCE, Math.max(1, Math.round(Number(fenceMeters) || storedFence)));
    setFenceMeters(n);
    if (n === storedFence && enabled === !!stored.enabled) return;
    setSavingFence(true);
    try {
      const ok = await persist({ enabled, fenceMeters: n, graceMinutes: storedGrace });
      if (ok === false) setFenceMeters(storedFence);
    } finally {
      setSavingFence(false);
    }
  };

  // 0 is a real value (no grace), so a blank or junk entry falls back to the
  // stored value rather than to 0.
  const commitGrace = async () => {
    const raw = Number(graceMinutes);
    const n = graceMinutes === '' || !Number.isFinite(raw)
      ? storedGrace
      : Math.min(MAX_GRACE, Math.max(0, Math.round(raw)));
    setGraceMinutes(n);
    if (n === storedGrace) return;
    setSavingGrace(true);
    try {
      const ok = await persist({ enabled, fenceMeters: stored.fenceMeters ?? DEFAULT_FENCE, graceMinutes: n });
      if (ok === false) setGraceMinutes(storedGrace);
    } finally {
      setSavingGrace(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">Tablet self-marking</p>
          <p className="mt-0.5 text-xs text-gray-500">
            When on, staff mark themselves in and out on a paired counter tablet, with a live
            selfie and a location check. When off, attendance stays manager-marked.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Tablet self-marking"
          disabled={savingEnabled}
          onClick={toggleEnabled}
          className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${
            enabled ? 'bg-primary-600' : 'bg-gray-200'
          }`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
              enabled ? 'left-5' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      <div>
        <label htmlFor="hr-fence-meters" className="block text-sm font-medium text-gray-700">
          Geofence radius (metres)
        </label>
        <input
          id="hr-fence-meters"
          type="number"
          min="1"
          max={MAX_FENCE}
          step="1"
          value={fenceMeters}
          disabled={savingFence || !isOwner}
          onChange={(e) => setFenceMeters(e.target.value)}
          onBlur={commitFence}
          className="mt-1 w-32 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-50"
        />
        <p className="mt-1 text-xs text-gray-500">
          How far from the restaurant&apos;s registered location a mark is still accepted.
          A mark is only refused when it is <em>provably</em> outside this radius — the
          device&apos;s own reported accuracy is subtracted first, so an indoor tablet with a
          poor fix is given the benefit of the doubt. Maximum {MAX_FENCE} m.
        </p>
        {!isOwner && (
          <p className="mt-1 text-xs text-gray-500">
            Only the owner can change the radius.
          </p>
        )}
      </div>

      <div>
        <label htmlFor="hr-grace-minutes" className="block text-sm font-medium text-gray-700">
          Grace minutes
        </label>
        <input
          id="hr-grace-minutes"
          type="number"
          min="0"
          max={MAX_GRACE}
          step="1"
          value={graceMinutes}
          disabled={savingGrace || !isOwner}
          onChange={(e) => setGraceMinutes(e.target.value)}
          onBlur={commitGrace}
          className="mt-1 w-32 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-50"
        />
        <p className="mt-1 text-xs text-gray-500">
          A staff-app mark within this many minutes of duty start or end counts as on time.
          Past it, the early / late-exit figures record the full minutes, not just the excess.
          0 to {MAX_GRACE}.
        </p>
        {!isOwner && (
          <p className="mt-1 text-xs text-gray-500">
            Only the owner can change the grace minutes.
          </p>
        )}
      </div>

      <div className="border-t border-gray-100 pt-6">
        <PairedKiosksList restaurantId={restaurantId} isOwner={isOwner} notify={notify} />
      </div>
    </div>
  );
}
