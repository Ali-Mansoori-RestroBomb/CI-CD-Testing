/**
 * StockAvailabilitySection — opt-in auto-disable of dishes when stock runs out.
 *
 * restaurant.settings.inventory.autoDisableOnZeroStock: boolean (default false).
 *   OFF — dish availability is fully manual; running out of an ingredient never hides a dish.
 *   ON  — a dish auto-flips to "unavailable" the moment any ingredient in its recipe (or its
 *         stock-link) hits zero, and flips back when restocked.
 * On change: save({ settings: { inventory: { autoDisableOnZeroStock: next } } }) → PATCH /restaurants/me.
 *
 * Props: { restaurant, save, refetch, notify }
 */
import { useState, useEffect } from 'react';

const OPTIONS = [
  { value: false, label: 'Off', desc: 'Availability stays manual. Running out of stock never hides a dish.' },
  { value: true, label: 'On', desc: 'A dish is auto-marked unavailable when any ingredient it uses hits zero, and comes back when restocked.' },
];

export default function StockAvailabilitySection({ restaurant, save, refetch, notify }) {
  const [value, setValue] = useState(restaurant?.settings?.inventory?.autoDisableOnZeroStock === true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(restaurant?.settings?.inventory?.autoDisableOnZeroStock === true);
  }, [restaurant?.settings?.inventory?.autoDisableOnZeroStock]);

  const choose = async (next) => {
    if (next === value || saving) return;
    setValue(next); // optimistic
    try {
      setSaving(true);
      const payload = { settings: { inventory: { autoDisableOnZeroStock: next } } };
      if (save) {
        await save(payload);
      } else {
        const { default: axios } = await import('../../../../api/axiosInstance.js');
        await axios.patch('/restaurants/me', payload);
        notify?.('success', 'Saved');
      }
    } finally {
      refetch?.();
      setSaving(false);
    }
  };

  return (
    <div>
      <p className="mb-3 text-sm text-slate-500">
        Automatically hide dishes from the menu, KDS and POS when they can no longer be made
        because a linked ingredient has run out. Requires recipes or stock-links to be set up.
      </p>
      <div role="radiogroup" aria-label="Auto-disable dishes when out of stock" className="grid gap-2 sm:grid-cols-2">
        {OPTIONS.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={saving}
              onClick={() => choose(o.value)}
              className={`rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40 cursor-pointer disabled:opacity-60 ${
                active ? 'border-orange-300 bg-orange-50' : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                    active ? 'border-orange-500' : 'border-slate-300'
                  }`}
                >
                  {active && <span className="h-2 w-2 rounded-full bg-orange-500" />}
                </span>
                <span className="text-sm font-semibold text-slate-800">{o.label}</span>
              </span>
              <span className="mt-1 block pl-6 text-xs text-slate-500">{o.desc}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
