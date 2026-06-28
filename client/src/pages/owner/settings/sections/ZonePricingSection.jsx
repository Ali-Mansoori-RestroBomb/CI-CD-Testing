/**
 * ZonePricingSection — AC markup (zone pricing) configuration.
 *
 * Source: original SettingsPage.jsx ~1127-1224
 * Gate: none (always visible under Billing & charges category).
 *
 * Props: { restaurant, save, refetch, notify }
 *   save(patchBody) — PATCH /restaurants/me via shell helper.
 *
 * Payload: save({ settings: { zonePricing: { ac } } })
 * where ac = { type, value } or null (disabled).
 *
 * ui-ux-pro-max guidance:
 *   - tabular-nums on the value input (number-tabular, Priority 6)
 *   - aria-pressed on type toggle buttons (aria-labels, Priority 1)
 *   - focus-visible ring on value input (focus-states, Priority 1)
 *   - disabled state while saving (loading-buttons, Priority 2)
 *   - No emoji — text-only controls (no-emoji-icons, Priority 4)
 */
import { useState, useEffect } from 'react';
import Button from '../../../../components/ui/Button.jsx';

export default function ZonePricingSection({ restaurant, save }) {
  const [acEnabled, setAcEnabled] = useState(!!restaurant?.settings?.zonePricing?.ac);
  const [acType, setAcType] = useState(
    restaurant?.settings?.zonePricing?.ac?.type || 'percent',
  );
  const [acValue, setAcValue] = useState(
    restaurant?.settings?.zonePricing?.ac?.value ?? '',
  );
  const [saving, setSaving] = useState(false);

  // Re-sync when restaurant refreshes
  useEffect(() => {
    setAcEnabled(!!restaurant?.settings?.zonePricing?.ac);
    setAcType(restaurant?.settings?.zonePricing?.ac?.type || 'percent');
    setAcValue(restaurant?.settings?.zonePricing?.ac?.value ?? '');
  }, [restaurant?.settings?.zonePricing]);

  const handleSave = async () => {
    setSaving(true);
    const ac = acEnabled
      ? { type: acType, value: Number(acValue) || 0 }
      : null;
    try {
      if (save) {
        await save({ settings: { zonePricing: { ac } } });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <p className="mb-4 text-sm text-slate-500">
        Add an AC surcharge on all dine-in AC table orders for items set to{' '}
        <strong>Auto</strong> AC pricing. Applies on top of the base price.
      </p>

      {/* Enable toggle */}
      <label className="mb-4 flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          aria-label="Enable AC markup"
          checked={acEnabled}
          onChange={(e) => setAcEnabled(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
        />
        <span className="text-sm font-medium text-slate-800">Enable AC markup</span>
      </label>

      {/* Type + value — only shown when enabled */}
      {acEnabled && (
        <div className="mb-4 flex flex-wrap items-end gap-3">
          {/* Type toggle */}
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">Type</p>
            <div
              className="flex overflow-hidden rounded-lg border border-slate-300 bg-white text-sm"
              role="group"
              aria-label="AC markup type"
            >
              {[
                ['percent', '% Percent'],
                ['flat', '₹ Flat'],
              ].map(([t, tlabel], idx) => (
                <button
                  key={t}
                  type="button"
                  aria-label={t === 'percent' ? 'Percent markup' : 'Flat markup'}
                  aria-pressed={acType === t}
                  onClick={() => setAcType(t)}
                  className={`px-3 py-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500 ${
                    acType === t
                      ? 'bg-orange-500 text-white'
                      : 'text-slate-600 hover:bg-orange-50 hover:text-orange-700'
                  }${idx > 0 ? ' border-l border-slate-300' : ''}`}
                >
                  {tlabel}
                </button>
              ))}
            </div>
          </div>

          {/* Value */}
          <div>
            <label
              className="mb-1 block text-xs font-medium text-slate-600"
              htmlFor="zone-ac-value"
            >
              {acType === 'percent' ? 'Markup (%)' : 'Extra charge (₹)'}
            </label>
            <input
              id="zone-ac-value"
              type="number"
              min="0"
              step={acType === 'percent' ? '0.5' : '1'}
              aria-label="AC markup value"
              value={acValue}
              onChange={(e) => setAcValue(e.target.value)}
              className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-orange-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
          </div>
        </div>
      )}

      {/* Live example */}
      {acEnabled && (
        <p className="mb-4 text-xs text-slate-500">
          Example: a ₹200 dish at an AC table{' '}
          {acType === 'percent'
            ? `→ ₹${Math.round(200 * (1 + (Number(acValue) || 0) / 100))}`
            : `→ ₹${200 + (Number(acValue) || 0)}`}
        </p>
      )}

      <Button onClick={handleSave} disabled={saving} loading={saving}>
        Save AC markup
      </Button>
    </div>
  );
}
