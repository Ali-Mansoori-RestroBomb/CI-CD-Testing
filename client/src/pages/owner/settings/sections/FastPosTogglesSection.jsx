/**
 * FastPosTogglesSection — captureCustomer + showImages toggles for Fast POS.
 *
 * Source: original SettingsPage.jsx ~322-403
 * Gate: hasPlanFeature(r, 'fastPos') — enforced at the category level in the registry.
 *
 * Props: { restaurant, save, refetch, notify }
 *   save(patchBody) — PATCH /restaurants/me, then refetch + success toast (from shell).
 *
 * Each toggle fires an immediate save with the complete fastPos sub-object
 * (both flags always sent together, matching the original behaviour).
 *
 * ui-ux-pro-max guidance:
 *   - Checkbox labels are fully clickable (cursor-pointer, full label wrapping)
 *   - focus-visible ring via standard class — doesn't override browser default
 *   - disabled during save to prevent double-submit (loading-buttons, Priority 2)
 *   - 44px min touch target via p-4 label padding (touch-target-size, Priority 2)
 *   - Orange/slate palette consistent with the owner dashboard (style-match, Priority 4)
 *   - No emoji — description text only (no-emoji-icons, Priority 4)
 */
import { useState, useEffect } from 'react';

export default function FastPosTogglesSection({ restaurant, save, refetch }) {
  const [captureCustomer, setCaptureCustomer] = useState(
    restaurant?.settings?.fastPos?.captureCustomer ?? true,
  );
  const [showImages, setShowImages] = useState(
    restaurant?.settings?.fastPos?.showImages ?? false,
  );
  const [saving, setSaving] = useState(false);

  // Re-sync when restaurant prop refreshes (e.g. after background refetch)
  useEffect(() => {
    setCaptureCustomer(restaurant?.settings?.fastPos?.captureCustomer ?? true);
    setShowImages(restaurant?.settings?.fastPos?.showImages ?? false);
  }, [restaurant?.settings?.fastPos?.captureCustomer, restaurant?.settings?.fastPos?.showImages]);

  /**
   * Optimistic toggle: update local state, then persist via save().
   * Always sends both flags to avoid partial writes on the fastPos sub-object.
   */
  const handleToggle = async (field, next) => {
    const nextCapture = field === 'captureCustomer' ? next : captureCustomer;
    const nextImages = field === 'showImages' ? next : showImages;

    // Optimistic UI update
    if (field === 'captureCustomer') setCaptureCustomer(next);
    else setShowImages(next);

    setSaving(true);
    try {
      if (save) {
        await save({
          settings: {
            fastPos: { captureCustomer: nextCapture, showImages: nextImages },
          },
        });
      }
    } finally {
      refetch?.();
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Capture customer name + phone */}
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          checked={captureCustomer}
          disabled={saving}
          onChange={(e) => handleToggle('captureCustomer', e.target.checked)}
          aria-label="Capture customer name and phone"
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">
            Capture customer name &amp; phone
          </span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Shows a name&nbsp;+&nbsp;phone row at the top of Fast POS. Turn off for
            high-volume counters where typing slows staff down.
          </span>
        </span>
      </label>

      {/* Show item images on tiles */}
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          checked={showImages}
          disabled={saving}
          onChange={(e) => handleToggle('showImages', e.target.checked)}
          aria-label="Show item images on tiles"
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">
            Show item images on tiles
          </span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Adds a thumbnail to each menu tile. Best for visual menus; turn off for
            dense, text-only counters.
          </span>
        </span>
      </label>
    </div>
  );
}
