/**
 * HideUnavailableSection — what the customer app does with a dish the outlet has
 * switched OFF (restaurant.settings.hideUnavailableOnApp, default false).
 *
 *   Show (default) — listed greyed out with an "Unavailable" badge, so a regular
 *                    knows the dish exists and is only sold out today.
 *   Hide           — left out of the customer app entirely: dine-in QR and
 *                    delivery, list, search, category row and suggestions. The
 *                    server filters it (public.controller getPublicMenu), so an
 *                    invisible dish cannot be ordered either.
 *
 * The setting existed since 2026-11-13 (La Tinns) with no switch in the
 * dashboard; this is that switch. A dish outside its service hours is not
 * "switched off" and still shows with its "from 8 AM" badge.
 *
 * On change: save({ settings: { hideUnavailableOnApp: next } }) → PATCH /restaurants/me.
 */
import { useState, useEffect } from 'react';

const OPTIONS = [
  { value: false, label: 'Show as unavailable', desc: 'Customers see the dish greyed out with an "Unavailable" badge.' },
  { value: true, label: 'Hide from customers', desc: 'The dish disappears from the customer app (dine-in QR and delivery) until you switch it back on.' },
];

export default function HideUnavailableSection({ restaurant, save, refetch, notify }) {
  const stored = restaurant?.settings?.hideUnavailableOnApp === true;
  const [value, setValue] = useState(stored);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setValue(stored); }, [stored]);

  const choose = async (next) => {
    if (next === value || saving) return;
    setValue(next);
    try {
      setSaving(true);
      const payload = { settings: { hideUnavailableOnApp: next } };
      if (save) {
        await save(payload);
      } else {
        const { default: axios } = await import('../../../../api/axiosInstance.js');
        await axios.patch('/restaurants/me', payload);
        notify?.('success', 'Saved');
      }
    } catch {
      setValue(!next);
      notify?.('error', 'Could not save. Try again.');
    } finally {
      refetch?.();
      setSaving(false);
    }
  };

  return (
    <div>
      <p className="mb-3 text-sm text-slate-500">
        When you switch a dish off on the Menu page, should customers still see it?
      </p>
      <div role="radiogroup" aria-label="Switched-off dishes in the customer app" className="grid gap-2 sm:grid-cols-2">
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
              className={`cursor-pointer rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40 disabled:opacity-60 ${
                active ? 'border-orange-300 bg-orange-50' : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${active ? 'border-orange-500' : 'border-slate-300'}`}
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
