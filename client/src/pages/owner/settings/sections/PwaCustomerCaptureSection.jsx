/**
 * PwaCustomerCaptureSection — control whether the Customer PWA asks for name + mobile.
 *
 * restaurant.settings.pwaCustomerCapture: 'optional' | 'mandatory' (default 'optional').
 *   optional  — asks, customer may skip (current behaviour)
 *   mandatory — must enter name + a valid mobile before placing the order
 * On change: save({ settings: { pwaCustomerCapture: next } }) → PATCH /restaurants/me.
 *
 * Props: { restaurant, save, refetch, notify }
 */
import { useState, useEffect } from 'react';

const OPTIONS = [
  { value: 'optional', label: 'Optional', desc: 'Customer is asked for name & mobile but can skip.' },
  { value: 'mandatory', label: 'Mandatory', desc: 'Customer must enter name + a valid mobile to order.' },
];

export default function PwaCustomerCaptureSection({ restaurant, save, refetch, notify }) {
  const [value, setValue] = useState(restaurant?.settings?.pwaCustomerCapture ?? 'optional');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(restaurant?.settings?.pwaCustomerCapture ?? 'optional');
  }, [restaurant?.settings?.pwaCustomerCapture]);

  const choose = async (next) => {
    if (next === value || saving) return;
    setValue(next); // optimistic
    try {
      setSaving(true);
      if (save) {
        await save({ settings: { pwaCustomerCapture: next } });
      } else {
        const { default: axios } = await import('../../../../api/axiosInstance.js');
        await axios.patch('/restaurants/me', { settings: { pwaCustomerCapture: next } });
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
        Controls the name &amp; mobile prompt customers see in the scan-to-order PWA.
      </p>
      <div role="radiogroup" aria-label="Customer details capture" className="grid gap-2 sm:grid-cols-2">
        {OPTIONS.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={o.value}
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
