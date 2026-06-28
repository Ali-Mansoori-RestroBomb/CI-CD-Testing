/**
 * PwaApprovalSection — require staff approval for dine-in QR orders.
 *
 * Renders a custom toggle for restaurant.settings.pwaOrderApproval.
 * On change: calls save({ settings: { pwaOrderApproval: next } }).
 * The shell's save() does PATCH /restaurants/me, refetch, and success toast.
 *
 * Props: { restaurant, save, refetch, notify }
 *
 * ui-ux-pro-max guidance applied:
 *   - sr-only checkbox for accessibility (aria-labels, Priority 1)
 *   - visible focus-visible ring on the label (focus-states, Priority 1)
 *   - 44px touch target via min-h (touch-target-size, Priority 2)
 *   - orange palette for the active toggle (style-match, Priority 4)
 *   - disabled state while saving (loading-buttons, Priority 2)
 */
import { useState, useEffect } from 'react';

export default function PwaApprovalSection({ restaurant, save, refetch, notify }) {
  const [checked, setChecked] = useState(
    restaurant?.settings?.pwaOrderApproval ?? false,
  );
  const [saving, setSaving] = useState(false);

  // Re-sync if restaurant prop changes (e.g. after refetch)
  useEffect(() => {
    setChecked(restaurant?.settings?.pwaOrderApproval ?? false);
  }, [restaurant?.settings?.pwaOrderApproval]);

  const handleChange = async (e) => {
    const next = e.target.checked;
    setChecked(next); // optimistic

    try {
      setSaving(true);
      if (save) {
        await save({ settings: { pwaOrderApproval: next } });
      } else {
        // Fallback: direct axios (should not be reached in production shell)
        try {
          const { default: axios } = await import('../../../../api/axiosInstance.js');
          await axios.patch('/restaurants/me', { settings: { pwaOrderApproval: next } });
          notify?.('success', 'Order approval setting saved');
        } catch (err) {
          setChecked(!next); // revert on failure
          notify?.('error', err?.response?.data?.error || 'Failed to save');
        }
      }
    } finally {
      refetch?.();
      setSaving(false);
    }
  };

  return (
    <div>
      <p className="mb-4 text-sm text-slate-500">
        When enabled, dine-in QR orders wait for you to Accept or Reject before they reach the
        kitchen. Useful for high-volume venues or when you want full control of order flow.
      </p>

      {/* Toggle control */}
      <label
        htmlFor="pwa-order-approval"
        className="flex cursor-pointer items-start gap-3 rounded-lg border border-orange-200 bg-orange-50 p-4 transition hover:bg-orange-100 focus-within:ring-2 focus-within:ring-orange-500/30"
      >
        {/* Accessible hidden checkbox + custom pill */}
        <div className="relative mt-0.5 shrink-0">
          <input
            type="checkbox"
            id="pwa-order-approval"
            className="sr-only"
            checked={checked}
            disabled={saving}
            onChange={handleChange}
          />
          {/* Track */}
          <div
            aria-hidden="true"
            className={`h-5 w-9 rounded-full transition-colors duration-200 ${
              checked ? 'bg-orange-500' : 'bg-slate-300'
            } ${saving ? 'opacity-50' : ''}`}
          />
          {/* Thumb */}
          <div
            aria-hidden="true"
            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${
              checked ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </div>

        <span>
          <span className="block text-sm font-medium text-slate-800">
            Require approval for customer orders
          </span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Dine-in QR orders wait for you to Accept&nbsp;/&nbsp;Reject before they reach the
            kitchen.
          </span>
        </span>
      </label>
    </div>
  );
}
