import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

const URGENCY_STYLES = {
  high: 'bg-red-50 border-red-200',
  medium: 'bg-amber-50 border-amber-200',
  low: 'bg-blue-50 border-blue-200',
};

function suggestionKey(s) {
  return `${s.trigger}|${s.label}|${(s.item_ids || []).join(',')}`;
}

export default function OfferEnginePanel({ data, refetch, restaurantId }) {
  const [activatingKey, setActivatingKey] = useState(null);
  const [error, setError] = useState('');

  const suggestions = data?.suggestions ?? (Array.isArray(data) ? data : []);

  if (!suggestions.length) {
    return (
      <div className="py-12 text-center text-sm text-gray-400">
        No offer suggestions right now. The Brain generates these based on your sales patterns.
      </div>
    );
  }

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
      refetch();
    } catch (e) {
      setError(e.response?.data?.error || 'Activation failed.');
    } finally {
      setActivatingKey(null);
    }
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-gray-500">{suggestions.length} suggestion{suggestions.length !== 1 ? 's' : ''}</p>
        <button
          type="button"
          onClick={refetch}
          className="rounded-lg border border-violet-200 px-3 py-1.5 text-sm text-violet-700 hover:bg-violet-50"
        >
          Refresh
        </button>
      </div>

      {error && (
        <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      <div className="space-y-3">
        {suggestions.map((s) => {
          const key = suggestionKey(s);
          const hours = Math.round((s.duration_minutes || 240) / 60);

          return (
            <div
              key={key}
              className={`rounded-2xl border p-4 ${URGENCY_STYLES[s.urgency] || 'border-gray-200 bg-gray-50'}`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  {s.trigger_label && (
                    <p className="mb-0.5 text-xs text-gray-500">{s.trigger_label}</p>
                  )}
                  <p className="font-semibold text-gray-800">{s.label}</p>
                  {s.description && (
                    <p className="mt-0.5 text-sm text-gray-600">{s.description}</p>
                  )}
                  <p className="mt-1 text-sm text-gray-600">
                    {s.type === 'percentage' ? `${s.value}% off` : `₹${s.value} off`}
                    {' · '}
                    {hours}h window
                  </p>
                  {s.target_items?.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {s.target_items.map((item, idx) => (
                        <span
                          key={idx}
                          className="rounded-full bg-white/80 border border-gray-200 px-2 py-0.5 text-xs text-gray-600"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="shrink-0">
                  <button
                    type="button"
                    onClick={() => activate(s)}
                    disabled={activatingKey === key}
                    className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-60"
                  >
                    {activatingKey === key ? 'Activating...' : 'Activate'}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
