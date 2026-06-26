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

/* Inline WhatsApp logo SVG — official shape, WhatsApp green (#25D366). No emoji. */
function WhatsAppIcon({ className = '' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={className}
      fill="currentColor"
    >
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

export default function AIOffersCard({ restaurantId, onActivated }) {
  const [suggestions, setSuggestions] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activatingKey, setActivatingKey] = useState(null);
  const [dismissed, setDismissed] = useState(() => new Set());
  const [error, setError] = useState('');
  // Map from suggestion key → { code, whatsapp_teaser } after activation
  const [activated, setActivated] = useState({});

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
      const res = await axios.post(
        `/restaurants/${restaurantId}/brain/offer-suggestions/activate`,
        {
          label: s.label,
          type: s.type,
          value: s.value,
          item_ids: s.item_ids || [],
          duration_minutes: s.duration_minutes ?? 240,
          trigger: s.trigger,
          whatsapp_teaser: s.whatsapp_teaser || '',
        }
      );
      const { code, whatsapp_teaser } = res.data ?? {};
      setActivated((prev) => ({ ...prev, [key]: { code, whatsapp_teaser } }));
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
        const activationResult = activated[key];
        const isActivated = Boolean(activationResult);

        /* Build wa.me link once the offer has been activated */
        let waLink = null;
        if (isActivated && activationResult.whatsapp_teaser && activationResult.code) {
          const teaserText = `${activationResult.whatsapp_teaser} Code: ${activationResult.code}`;
          waLink = `https://wa.me/?text=${encodeURIComponent(teaserText)}`;
        }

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
                {/* Teaser preview — shown on card if present, whether or not activated */}
                {s.whatsapp_teaser && (
                  <p className="mt-1.5 text-xs italic text-gray-500">
                    &ldquo;{s.whatsapp_teaser}&rdquo;
                  </p>
                )}
                {/* Share link — only appears after activation, only if teaser + code available */}
                {waLink && (
                  <a
                    href={waLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Share on WhatsApp"
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#25D366] px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366]"
                  >
                    <WhatsAppIcon className="h-3.5 w-3.5 shrink-0" />
                    Share on WhatsApp
                  </a>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => dismiss(s)}
                  className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-600 hover:bg-white"
                >
                  Dismiss
                </button>
                {!isActivated && (
                  <button
                    type="button"
                    onClick={() => activate(s)}
                    disabled={activatingKey === key}
                    className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                  >
                    {activatingKey === key ? '…' : 'Activate'}
                  </button>
                )}
                {isActivated && (
                  <span className="rounded-lg bg-green-100 px-3 py-1.5 text-xs font-medium text-green-700">
                    Active
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
