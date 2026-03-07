import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';

const AGGRESSIVENESS_OPTIONS = [
  { value: 'subtle', label: 'Subtle', desc: 'Checkout suggestions only, max 1' },
  { value: 'moderate', label: 'Moderate', desc: 'Cart + checkout, max 2' },
  { value: 'active', label: 'Active', desc: 'Cart + size nudge + checkout, max 3' },
];

export default function UpsellSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const upsell = restaurant?.settings?.upsell || {};

  const [enabled, setEnabled] = useState(upsell.enabled ?? false);
  const [aggressiveness, setAggressiveness] = useState(upsell.aggressiveness ?? 'moderate');
  const [maxSuggestionsPerOrder, setMaxSuggestionsPerOrder] = useState(upsell.maxSuggestionsPerOrder ?? 2);
  const [menuItems, setMenuItems] = useState([]);
  const [priorityIds, setPriorityIds] = useState([]);
  const [excludedIds, setExcludedIds] = useState([]);
  const [customPairings, setCustomPairings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/menu/items`)
      .then((res) => setMenuItems(Array.isArray(res.data) ? res.data : []))
      .catch(() => setError('Failed to load menu'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    if (!restaurant) return;
    const u = restaurant.settings?.upsell || {};
    setEnabled(u.enabled ?? false);
    setAggressiveness(u.aggressiveness ?? 'moderate');
    setMaxSuggestionsPerOrder(u.maxSuggestionsPerOrder ?? 2);
    setPriorityIds(Array.isArray(u.priorityItemIds) ? u.priorityItemIds.map((id) => id?.toString?.() ?? id) : []);
    setExcludedIds(Array.isArray(u.excludedItemIds) ? u.excludedItemIds.map((id) => id?.toString?.() ?? id) : []);
    setCustomPairings(
      Array.isArray(u.customPairings)
        ? u.customPairings.map((p) => ({
            triggerItemId: p.triggerItemId?.toString?.() ?? p.triggerItemId,
            suggestItemId: p.suggestItemId?.toString?.() ?? p.suggestItemId,
          }))
        : []
    );
  }, [restaurant]);

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const existingUpsell = restaurant?.settings?.upsell || {};
      await axios.patch('/restaurants/me', {
        settings: {
          ...restaurant?.settings,
          upsell: {
            ...existingUpsell,
            enabled,
            aggressiveness,
            maxSuggestionsPerOrder: Math.max(1, Math.min(5, Number(maxSuggestionsPerOrder) || 2)),
            excludedItemIds: excludedIds.length ? excludedIds : undefined,
            customPairings: customPairings.filter((p) => p.triggerItemId && p.suggestItemId).length
              ? customPairings.filter((p) => p.triggerItemId && p.suggestItemId)
              : undefined,
          },
        },
      });
      setSuccess('Upsell settings saved.');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const togglePriority = (id) => {
    const s = id?.toString?.() ?? id;
    setPriorityIds((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  };
  const toggleExcluded = (id) => {
    const s = id?.toString?.() ?? id;
    setExcludedIds((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  };
  const addPairing = () => setCustomPairings((prev) => [...prev, { triggerItemId: '', suggestItemId: '' }]);
  const removePairing = (i) => setCustomPairings((prev) => prev.filter((_, idx) => idx !== i));
  const updatePairing = (i, field, value) => {
    setCustomPairings((prev) => prev.map((p, idx) => (idx === i ? { ...p, [field]: value } : p)));
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Upsell settings"
        description="Control add-on suggestions shown to customers."
      />
      <div className="mb-4">
        <Link to="/menu/upsell" className="text-sm font-medium text-primary-600 hover:underline">
          Waiter upsell (priority items) →
        </Link>
      </div>

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {success && <Alert variant="success" className="mb-4">{success}</Alert>}

      <Card className="mb-6">
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-gray-900">Enable upselling</p>
              <p className="text-sm text-gray-500">Show “add this?” suggestions in the customer app</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={() => setEnabled((e) => !e)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${enabled ? 'bg-primary-600' : 'bg-gray-200'}`}
            >
              <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : 'translate-x-1'}`} />
            </button>
          </div>

          <div>
            <label className="block font-medium text-gray-900">Aggressiveness</label>
            <p className="mb-2 text-sm text-gray-500">How often and where we show suggestions</p>
            <div className="space-y-2">
              {AGGRESSIVENESS_OPTIONS.map((opt) => (
                <label key={opt.value} className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 p-3 hover:bg-gray-50">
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

          <div>
            <label className="block font-medium text-gray-900">Max suggestions per order</label>
            <p className="mb-2 text-sm text-gray-500">Cap on how many upsell prompts per session (1–5)</p>
            <select
              value={maxSuggestionsPerOrder}
              onChange={(e) => setMaxSuggestionsPerOrder(Number(e.target.value))}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </div>

          {!loading && menuItems.length > 0 && (
            <>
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
                  {menuItems.length > 50 && <p className="text-xs text-gray-500">Showing first 50. Use Waiter upsell for full list.</p>}
                </div>
              </div>

              <div>
                <label className="block font-medium text-gray-900">Custom pairings</label>
                <p className="mb-2 text-sm text-gray-500">When customer adds X, suggest Y</p>
                {customPairings.map((p, i) => (
                  <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
                    <select
                      value={p.triggerItemId || ''}
                      onChange={(e) => updatePairing(i, 'triggerItemId', e.target.value)}
                      className="rounded border border-gray-300 px-2 py-1.5 text-sm"
                    >
                      <option value="">Select trigger item</option>
                      {menuItems.map((m) => (
                        <option key={m._id} value={m._id}>{m.name}</option>
                      ))}
                    </select>
                    <span className="text-gray-500">→ suggest</span>
                    <select
                      value={p.suggestItemId || ''}
                      onChange={(e) => updatePairing(i, 'suggestItemId', e.target.value)}
                      className="rounded border border-gray-300 px-2 py-1.5 text-sm"
                    >
                      <option value="">Select suggestion</option>
                      {menuItems.map((m) => (
                        <option key={m._id} value={m._id}>{m.name}</option>
                      ))}
                    </select>
                    <button type="button" onClick={() => removePairing(i)} className="text-red-600 text-sm hover:underline">
                      Remove
                    </button>
                  </div>
                ))}
                <button type="button" onClick={addPairing} className="text-sm font-medium text-primary-600 hover:underline">
                  + Add pairing
                </button>
              </div>
            </>
          )}

          <Button onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save upsell settings'}
          </Button>
        </div>
      </Card>
    </div>
  );
}
