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

export default function HrSelfMarkingSection({ restaurant, save, notify }) {
  const role = useAuthStore((s) => s.user?.role);
  // Pairing/revoking a tablet is owner-only server-side (hr.routes.js: a
  // kiosk token is at least as sensitive as removing one) — the ENABLED
  // toggle and fence radius go through the general PATCH /restaurants/me,
  // which is owner-or-manager, so only PairedKiosksList's own actions are
  // gated on this.
  const isOwner = role === 'owner';
  const restaurantId = restaurant?._id;

  const stored = restaurant?.settings?.hrSelfMarking || {};
  const [enabled, setEnabled] = useState(!!stored.enabled);
  const [fenceMeters, setFenceMeters] = useState(stored.fenceMeters ?? DEFAULT_FENCE);
  const [savingEnabled, setSavingEnabled] = useState(false);
  const [savingFence, setSavingFence] = useState(false);

  // Re-sync local drafts when the restaurant doc refreshes from outside this
  // section (a refetch after another section's save, or this section's own
  // save resolving) — not on every keystroke in the fence field.
  useEffect(() => { setEnabled(!!stored.enabled); }, [stored.enabled]);
  useEffect(() => { setFenceMeters(stored.fenceMeters ?? DEFAULT_FENCE); }, [stored.fenceMeters]);

  // restaurant.controller.js's patchMe does a SHALLOW merge of `settings`,
  // and `hrSelfMarking` has no per-field whitelist entry there that merges
  // its own two keys onto what's stored (unlike e.g. `kitchen` or
  // `inventoryLock`) — so a save carrying only one field would silently drop
  // the other. Every save from here sends both together.
  const persist = (next) => save({ settings: { hrSelfMarking: next } });

  const toggleEnabled = async () => {
    const next = !enabled;
    setEnabled(next);
    setSavingEnabled(true);
    try {
      await persist({ enabled: next, fenceMeters: Number(fenceMeters) || DEFAULT_FENCE });
    } finally {
      setSavingEnabled(false);
    }
  };

  const commitFence = async () => {
    const n = Math.max(1, Math.round(Number(fenceMeters) || stored.fenceMeters || DEFAULT_FENCE));
    setFenceMeters(n);
    if (n === (stored.fenceMeters ?? DEFAULT_FENCE) && enabled === !!stored.enabled) return;
    setSavingFence(true);
    try {
      await persist({ enabled, fenceMeters: n });
    } finally {
      setSavingFence(false);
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
          step="1"
          value={fenceMeters}
          disabled={savingFence}
          onChange={(e) => setFenceMeters(e.target.value)}
          onBlur={commitFence}
          className="mt-1 w-32 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-50"
        />
        <p className="mt-1 text-xs text-gray-500">
          How far from the restaurant&apos;s registered location a mark is still accepted.
        </p>
      </div>

      <div className="border-t border-gray-100 pt-6">
        <PairedKiosksList restaurantId={restaurantId} isOwner={isOwner} notify={notify} />
      </div>
    </div>
  );
}
