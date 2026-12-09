/**
 * UpsellSection — extracted from UpsellSettingsPage.jsx.
 *
 * Whole body of the UpsellSettingsPage, minus PageHeader and outer div wrapper.
 * No plan gate in the original page; none here.
 *
 * Props: { restaurant, refetch, notify }
 *   notify(type, msg) — 'success' | 'error'
 */
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../../../api/axiosInstance.js';
import Button from '../../../../components/ui/Button.jsx';

/** One switch per place, under the main switch. Keys match server utils/upsellSurface.js. */
const SURFACES = [
  {
    key: 'pwa',
    label: 'Customer QR app',
    desc: 'When a guest adds a dish, a card suggests a side or drink. The cart shows "You may also like", and the dish page offers the bigger size.',
  },
  {
    key: 'kiosk',
    label: 'Kiosk',
    desc: 'The kiosk shows "You may also like" before the guest pays.',
  },
  {
    key: 'fastPos',
    label: 'Fast POS',
    desc: 'Staff see a suggestion strip under the cart, and "Goes well with" items when they tap a dish.',
  },
  {
    key: 'flashPos',
    label: 'Flash and Super Flash POS',
    desc: 'Same as Fast POS, on the token counter screens.',
  },
];
const surfacesFrom = (u) => Object.fromEntries(SURFACES.map((s) => [s.key, u?.surfaces?.[s.key] !== false]));

/** Plain on/off switch, same look as the rest of Settings. */
function Switch({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-primary-600' : 'bg-gray-200'}`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-1'}`}
      />
    </button>
  );
}

const AGGRESSIVENESS_OPTIONS = [
  { value: 'subtle', label: 'Subtle', desc: 'Checkout suggestions only, max 1' },
  { value: 'moderate', label: 'Moderate', desc: 'Cart + checkout, max 2' },
  { value: 'active', label: 'Active', desc: 'Cart + size nudge + checkout, max 3' },
];

export default function UpsellSection({ restaurant, refetch, notify }) {
  const restaurantId = restaurant?._id;
  const upsell = restaurant?.settings?.upsell || {};

  const [enabled, setEnabled] = useState(upsell.enabled ?? false);
  const [surfaces, setSurfaces] = useState(() => surfacesFrom(upsell));
  const [aggressiveness, setAggressiveness] = useState(upsell.aggressiveness ?? 'moderate');
  const [maxSuggestionsPerOrder, setMaxSuggestionsPerOrder] = useState(
    upsell.maxSuggestionsPerOrder ?? 2,
  );
  const [menuItems, setMenuItems] = useState([]);
  const [excludedIds, setExcludedIds] = useState([]);
  const [customPairings, setCustomPairings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/menu/items`)
      .then((res) => setMenuItems(Array.isArray(res.data) ? res.data : []))
      .catch(() => notify('error', 'Failed to load menu'))
      .finally(() => setLoading(false));
  }, [restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!restaurant) return;
    const u = restaurant.settings?.upsell || {};
    setEnabled(u.enabled ?? false);
    setSurfaces(surfacesFrom(u));
    setAggressiveness(u.aggressiveness ?? 'moderate');
    setMaxSuggestionsPerOrder(u.maxSuggestionsPerOrder ?? 2);
    setExcludedIds(
      Array.isArray(u.excludedItemIds)
        ? u.excludedItemIds.map((id) => id?.toString?.() ?? id)
        : [],
    );
    setCustomPairings(
      Array.isArray(u.customPairings)
        ? u.customPairings.map((p) => ({
            triggerItemId: p.triggerItemId?.toString?.() ?? p.triggerItemId,
            suggestItemId: p.suggestItemId?.toString?.() ?? p.suggestItemId,
          }))
        : [],
    );
  }, [restaurant]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const existingUpsell = restaurant?.settings?.upsell || {};
      await axios.patch('/restaurants/me', {
        settings: {
          ...restaurant?.settings,
          upsell: {
            ...existingUpsell,
            enabled,
            surfaces,
            aggressiveness,
            maxSuggestionsPerOrder: Math.max(1, Math.min(5, Number(maxSuggestionsPerOrder) || 2)),
            excludedItemIds: excludedIds.length ? excludedIds : undefined,
            customPairings: customPairings.filter((p) => p.triggerItemId && p.suggestItemId)
              .length
              ? customPairings.filter((p) => p.triggerItemId && p.suggestItemId)
              : undefined,
          },
        },
      });
      refetch();
      notify('success', 'Upsell settings saved.');
    } catch (err) {
      notify('error', err.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const toggleExcluded = (id) => {
    const s = id?.toString?.() ?? id;
    setExcludedIds((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  };

  const addPairing = () =>
    setCustomPairings((prev) => [...prev, { triggerItemId: '', suggestItemId: '' }]);
  const removePairing = (i) =>
    setCustomPairings((prev) => prev.filter((_, idx) => idx !== i));
  const updatePairing = (i, field, value) => {
    setCustomPairings((prev) =>
      prev.map((p, idx) => (idx === i ? { ...p, [field]: value } : p)),
    );
  };

  return (
    <div className="space-y-6">
      {/* Waiter upsell link */}
      <div>
        <Link
          to="/menu/upsell"
          className="text-sm font-medium text-primary-600 hover:underline focus:outline-none focus-visible:underline"
        >
          Waiter upsell (priority items) →
        </Link>
      </div>

      {/* Main switch — the ONLY place upsell is switched off (Smart features no longer has one). */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-medium text-gray-900">Show upsell suggestions</p>
          <p className="text-sm text-gray-500">
            Main switch. Off means no upsell anywhere: customer app, kiosk and every POS.
          </p>
        </div>
        <Switch checked={enabled} onChange={setEnabled} label="Show upsell suggestions" />
      </div>

      {/* Per-place switches — only count while the main switch is on. */}
      <div>
        <p className="font-medium text-gray-900">Where to show them</p>
        <p className="mb-2 text-sm text-gray-500">
          {enabled ? 'Turn off any place you do not want suggestions.' : 'Turn on the main switch first.'}
        </p>
        <div className={`divide-y divide-gray-100 rounded-lg border border-gray-200 ${enabled ? '' : 'opacity-60'}`}>
          {SURFACES.map((sf) => (
            <div key={sf.key} className="flex items-start justify-between gap-4 p-3">
              <div>
                <p className="text-sm font-medium text-gray-900">{sf.label}</p>
                <p className="text-sm text-gray-500">{sf.desc}</p>
              </div>
              <Switch
                checked={enabled && surfaces[sf.key]}
                onChange={(v) => setSurfaces((prev) => ({ ...prev, [sf.key]: v }))}
                label={sf.label}
                disabled={!enabled}
              />
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-gray-500">
          Press Save upsell settings below for changes to apply. Screens that are already open pick them up when they next reload.
        </p>
      </div>

      {/* Aggressiveness */}
      <div>
        <label className="block font-medium text-gray-900">Aggressiveness</label>
        <p className="mb-2 text-sm text-gray-500">How often and where we show suggestions</p>
        <div className="space-y-2">
          {AGGRESSIVENESS_OPTIONS.map((opt) => (
            <label
              key={opt.value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 p-3 hover:bg-gray-50"
            >
              <input
                type="radio"
                name="aggressiveness"
                value={opt.value}
                checked={aggressiveness === opt.value}
                onChange={() => setAggressiveness(opt.value)}
                className="mt-1"
              />
              <div>
                <p className="font-medium text-gray-900">{opt.label}</p>
                <p className="text-sm text-gray-500">{opt.desc}</p>
              </div>
            </label>
          ))}
        </div>
      </div>

      {/* Max suggestions per order */}
      <div>
        <label className="block font-medium text-gray-900">Max suggestions per order</label>
        <p className="mb-2 text-sm text-gray-500">Cap on how many upsell prompts per session (1–5)</p>
        <select
          value={maxSuggestionsPerOrder}
          onChange={(e) => setMaxSuggestionsPerOrder(Number(e.target.value))}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>

      {!loading && menuItems.length > 0 && (
        <>
          {/* Excluded items */}
          <div>
            <label className="block font-medium text-gray-900">Excluded items</label>
            <p className="mb-2 text-sm text-gray-500">Never suggest these items as add-ons</p>
            <div className="max-h-40 overflow-y-auto rounded-lg border border-gray-200 p-2">
              {menuItems.slice(0, 50).map((item) => {
                const id = item._id?.toString?.() ?? item._id;
                const checked = excludedIds.includes(id);
                return (
                  <label key={id} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleExcluded(id)}
                    />
                    <span>{item.name}</span>
                  </label>
                );
              })}
              {menuItems.length > 50 && (
                <p className="text-xs text-gray-500">
                  Showing first 50. Use Waiter upsell for full list.
                </p>
              )}
            </div>
          </div>

          {/* Custom pairings */}
          <div>
            <label className="block font-medium text-gray-900">Custom pairings</label>
            <p className="mb-2 text-sm text-gray-500">When customer adds X, suggest Y</p>
            {customPairings.map((p, i) => (
              <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
                <select
                  value={p.triggerItemId || ''}
                  onChange={(e) => updatePairing(i, 'triggerItemId', e.target.value)}
                  className="rounded border border-gray-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                >
                  <option value="">Select trigger item</option>
                  {menuItems.map((m) => (
                    <option key={m._id} value={m._id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <span className="text-gray-500">→ suggest</span>
                <select
                  value={p.suggestItemId || ''}
                  onChange={(e) => updatePairing(i, 'suggestItemId', e.target.value)}
                  className="rounded border border-gray-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                >
                  <option value="">Select suggestion</option>
                  {menuItems.map((m) => (
                    <option key={m._id} value={m._id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => removePairing(i)}
                  className="text-sm text-red-600 hover:underline focus:outline-none focus-visible:underline"
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={addPairing}
              className="text-sm font-medium text-primary-600 hover:underline focus:outline-none focus-visible:underline"
            >
              + Add pairing
            </button>
          </div>
        </>
      )}

      <Button onClick={handleSave} disabled={saving}>
        {saving ? 'Saving...' : 'Save upsell settings'}
      </Button>
    </div>
  );
}
