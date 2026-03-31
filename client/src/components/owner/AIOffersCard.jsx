import { useEffect, useState, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';

const URGENCY_STYLES = {
  high: 'bg-red-50 border-red-200',
  medium: 'bg-amber-50 border-amber-200',
  low: 'bg-blue-50 border-blue-200',
};

function suggestionKey(s) {
  return `${s.trigger}|${s.label}|${(s.item_ids || []).join(',')}`;
}

export default function AIOffersCard({ restaurantId, onActivated }) {
  const [suggestions, setSuggestions] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activatingKey, setActivatingKey] = useState(null);
  const [dismissed, setDismissed] = useState(() => new Set());
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    setError('');
    axios
      .get(`/restaurants/${restaurantId}/brain/offer-suggestions`)
      .then((r) => setSuggestions(r.data?.suggestions ?? []))
      .catch(() => {
        setSuggestions([]);
        setError('Could not load suggestions.');
      })
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    load();
  }, [load]);

  const activate = async (s) => {
    const key = suggestionKey(s);
    setActivatingKey(key);
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/brain/offer-suggestions/activate`, {
        label: s.label,
        type: s.type,
        value: s.value,
        item_ids: s.item_ids || [],
        duration_minutes: s.duration_minutes ?? 240,
        trigger: s.trigger,
      });
      setDismissed((d) => new Set(d).add(key));
      onActivated?.();
    } catch (e) {
      setError(e.response?.data?.error || 'Activation failed.');
    } finally {
      setActivatingKey(null);
    }
  };

  const dismiss = (s) => {
    setDismissed((d) => new Set(d).add(suggestionKey(s)));
  };

  if (loading) {
    return <div className="mb-6 h-24 rounded-xl bg-gray-100 animate-pulse" aria-hidden />;
  }

  const visible = (suggestions || []).filter((s) => !dismissed.has(suggestionKey(s)));
  if (!visible.length) return null;

  return (
    <div className="mb-8 space-y-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-violet-700">Brain offer suggestions</p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {visible.map((s) => {
        const key = suggestionKey(s);
        const hours = Math.round((s.duration_minutes || 240) / 60);
        return (
          <div
            key={key}
            className={`rounded-2xl border p-4 ${URGENCY_STYLES[s.urgency] || 'border-gray-200 bg-gray-50'}`}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="mb-0.5 text-xs text-gray-500">{s.trigger_label}</p>
                <p className="font-semibold text-gray-800">{s.label}</p>
                <p className="mt-0.5 text-sm text-gray-600">
                  {s.type === 'percentage' ? `${s.value}% off` : `₹${s.value} off`}
                  {' · '}
                  {hours}h window
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => dismiss(s)}
                  className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-600 hover:bg-white"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={() => activate(s)}
                  disabled={activatingKey === key}
                  className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                >
                  {activatingKey === key ? '…' : 'Activate'}
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
