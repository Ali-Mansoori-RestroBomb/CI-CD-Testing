/**
 * TableSessionsSection — auto-close idle dine-in table sessions.
 *
 * Shows a number input for tableSessionIdleTimeoutMinutes.
 * 0 = off. Valid range 0–1440. Clamped on save.
 *
 * Save wiring: save({ settings: { tableSessionIdleTimeoutMinutes: N } })
 * The shell's save() does PATCH /restaurants/me, refetch, and success toast.
 *
 * Props: { restaurant, save, refetch, notify }
 *
 * ui-ux-pro-max guidance applied:
 *   - visible label (input-labels, Priority 8)
 *   - helper text below field (input-helper-text, Priority 8)
 *   - min 44px touch target on button (touch-target-size, Priority 2)
 *   - focus-visible ring (focus-states, Priority 1)
 *   - tabular-nums on number input (number-tabular, Priority 6)
 *   - loading state disables button (loading-buttons, Priority 2)
 */
import { useState } from 'react';

// Save / floppy-disk icon
const IconSave = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="16"
    height="16"
    aria-hidden="true"
  >
    <path d="M4 4 h9 l3 3 v9 a1 1 0 01-1 1 H4 a1 1 0 01-1-1 V5 a1 1 0 011-1z" />
    <path d="M7 4 v4 h6 V4" />
    <rect x="6" y="12" width="8" height="5" rx="0.5" />
  </svg>
);

export default function TableSessionsSection({ restaurant, save, refetch, notify }) {
  const [minutes, setMinutes] = useState(
    restaurant?.settings?.tableSessionIdleTimeoutMinutes ?? 0,
  );
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    const clamped = Math.min(1440, Math.max(0, Number(minutes) || 0));
    if (save) {
      await save({ settings: { ...restaurant?.settings, tableSessionIdleTimeoutMinutes: clamped } });
    } else {
      // Fallback: direct axios (should not be reached in production shell)
      try {
        const { default: axios } = await import('../../../../api/axiosInstance.js');
        await axios.patch('/restaurants/me', {
          settings: { tableSessionIdleTimeoutMinutes: clamped },
        });
        refetch?.();
        notify?.('success', 'Table session timeout saved');
      } catch (e) {
        notify?.('error', e?.response?.data?.error || 'Failed to save');
      }
    }
    setSaving(false);
  };

  return (
    <div>
      <p className="mb-4 text-sm text-slate-500">
        If customers scan a table QR but never place an order, you can automatically free the table
        after a period with no activity. Sessions that already have orders or a bill request are
        never closed this way.
      </p>

      <div className="mb-4 max-w-xs">
        <label
          htmlFor="table-idle-timeout"
          className="mb-1 block text-sm font-medium text-slate-700"
        >
          Auto-close empty session after (minutes)
        </label>
        <input
          id="table-idle-timeout"
          type="number"
          min={0}
          max={1440}
          value={minutes}
          onChange={(e) => setMinutes(Math.max(0, parseInt(e.target.value, 10) || 0))}
          disabled={saving}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums text-slate-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 disabled:opacity-60"
        />
        <p className="mt-1 text-xs text-slate-500">
          0 = off. Typical values: 10–15. Checked every 2 minutes on the server.
        </p>
      </div>

      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-orange-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 disabled:pointer-events-none disabled:opacity-60"
      >
        {saving ? (
          <svg
            className="h-4 w-4 animate-spin"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        ) : (
          IconSave
        )}
        {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}
