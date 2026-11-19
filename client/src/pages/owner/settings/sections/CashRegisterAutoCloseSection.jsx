/**
 * CashRegisterAutoCloseSection — toggle the automatic day-close of a forgotten drawer.
 *
 * Controls restaurant.settings.cashRegister.autoDayClose (default OFF).
 * On change: save({ settings: { cashRegister: { autoDayClose: next } } }).
 * The shell's save() does PATCH /restaurants/me, refetch, and success toast.
 *
 * Props: { restaurant, save, refetch }
 * Same toggle markup as CashRegisterReminderSection.
 */
import { useState, useEffect } from 'react';

export default function CashRegisterAutoCloseSection({ restaurant, save, refetch }) {
  const [checked, setChecked] = useState(restaurant?.settings?.cashRegister?.autoDayClose === true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setChecked(restaurant?.settings?.cashRegister?.autoDayClose === true);
  }, [restaurant?.settings?.cashRegister?.autoDayClose]);

  const handleChange = async (e) => {
    const next = e.target.checked;
    setChecked(next); // optimistic
    try {
      setSaving(true);
      // save() reports a failure by returning false, and has already shown the error.
      if ((await save({ settings: { cashRegister: { autoDayClose: next } } })) === false) setChecked(!next);
    } finally {
      refetch?.();
      setSaving(false);
    }
  };

  return (
    <div>
      <p className="mb-4 text-sm text-slate-500">
        When this is on, a drawer still open when your business day starts is closed automatically,
        uncounted. This includes a drawer opened early, before the business day starts. When it is
        off, a drawer stays open until someone closes it.
      </p>

      <label
        htmlFor="cash-register-auto-close"
        className="flex cursor-pointer items-start gap-3 rounded-lg border border-orange-200 bg-orange-50 p-4 transition hover:bg-orange-100 focus-within:ring-2 focus-within:ring-orange-500/30"
      >
        <div className="relative mt-0.5 shrink-0">
          <input
            type="checkbox"
            id="cash-register-auto-close"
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
            Close the drawer automatically at day end
          </span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Off by default. Leave it off if staff open the drawer before the business day starts.
          </span>
        </span>
      </label>
    </div>
  );
}
