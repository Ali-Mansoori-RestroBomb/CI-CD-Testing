/**
 * CashRegisterReminderSection — toggle push reminders to open/close the drawer.
 *
 * Controls restaurant.settings.cashRegister.remindersEnabled (default ON).
 * On change: save({ settings: { cashRegister: { remindersEnabled: next } } }).
 * The shell's save() does PATCH /restaurants/me, refetch, and success toast.
 *
 * Props: { restaurant, save, refetch, notify }
 * Mirrors PwaApprovalSection's accessible toggle (sr-only checkbox, focus ring,
 * 44px target, orange active pill, disabled-while-saving).
 */
import { useState, useEffect } from 'react';

export default function CashRegisterReminderSection({ restaurant, save, refetch, notify }) {
  const [checked, setChecked] = useState(
    restaurant?.settings?.cashRegister?.remindersEnabled !== false,
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setChecked(restaurant?.settings?.cashRegister?.remindersEnabled !== false);
  }, [restaurant?.settings?.cashRegister?.remindersEnabled]);

  const handleChange = async (e) => {
    const next = e.target.checked;
    setChecked(next); // optimistic
    try {
      setSaving(true);
      if (save) {
        await save({ settings: { cashRegister: { remindersEnabled: next } } });
      } else {
        try {
          const { default: axios } = await import('../../../../api/axiosInstance.js');
          await axios.patch('/restaurants/me', { settings: { cashRegister: { remindersEnabled: next } } });
          notify?.('success', 'Cash register reminders saved');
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
        Get a push notification to <strong>open</strong> the cash register when orders start coming
        in with no drawer running, and to <strong>close</strong> it when a drawer is left open past
        the end of the day. Sent to owner, manager, and cashier at most once each per day.
      </p>

      <label
        htmlFor="cash-register-reminders"
        className="flex cursor-pointer items-start gap-3 rounded-lg border border-orange-200 bg-orange-50 p-4 transition hover:bg-orange-100 focus-within:ring-2 focus-within:ring-orange-500/30"
      >
        <div className="relative mt-0.5 shrink-0">
          <input
            type="checkbox"
            id="cash-register-reminders"
            className="sr-only"
            checked={checked}
            disabled={saving}
            onChange={handleChange}
          />
          <div
            aria-hidden="true"
            className={`h-5 w-9 rounded-full transition-colors duration-200 ${
              checked ? 'bg-orange-500' : 'bg-slate-300'
            } ${saving ? 'opacity-50' : ''}`}
          />
          <div
            aria-hidden="true"
            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${
              checked ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </div>

        <span>
          <span className="block text-sm font-medium text-slate-800">
            Cash register open / close reminders
          </span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Push reminders so a drawer is never left unopened or unclosed.
          </span>
        </span>
      </label>
    </div>
  );
}
