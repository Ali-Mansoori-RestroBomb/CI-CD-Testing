import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { getWaitlistView } from '../../api.js';

export default function WaitlistViewPage() {
  const { restaurantId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [findName, setFindName] = useState('');
  const [highlightPosition, setHighlightPosition] = useState(null);

  useEffect(() => {
    if (!restaurantId) {
      setLoading(false);
      setError('Invalid link');
      return;
    }
    setLoading(true);
    setError('');
    getWaitlistView(restaurantId)
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        const msg = err.response?.data?.error || err.message || 'Failed to load waitlist';
        setError(msg);
        setData(null);
      })
      .finally(() => setLoading(false));
  }, [restaurantId]);

  const handleFind = () => {
    if (!data?.entries?.length || !findName.trim()) {
      setHighlightPosition(null);
      return;
    }
    const name = findName.trim().toLowerCase();
    const idx = data.entries.findIndex((e) => (e.guestName || '').toLowerCase().includes(name));
    setHighlightPosition(idx >= 0 ? data.entries[idx].position : null);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-md text-center text-gray-500">Loading waitlist…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-6 text-center">
          <p className="text-gray-700">{error}</p>
          <p className="mt-2 text-sm text-gray-500">
            The restaurant may not have waitlist enabled, or the link is invalid.
          </p>
        </div>
      </div>
    );
  }

  const restaurantName = data?.restaurantName || 'Restaurant';
  const entries = data?.entries || [];

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-md">
        <h1 className="text-xl font-semibold text-gray-900">{restaurantName}</h1>
        <p className="mt-1 text-sm text-gray-500">Current waitlist</p>

        {entries.length === 0 ? (
          <div className="mt-6 rounded-xl border border-gray-200 bg-white p-6 text-center text-gray-500">
            No one on the waitlist right now.
          </div>
        ) : (
          <>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                placeholder="Find my position (name)"
                value={findName}
                onChange={(e) => setFindName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleFind()}
                className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                aria-label="Search by guest name"
              />
              <button
                type="button"
                onClick={handleFind}
                className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"
              >
                Find
              </button>
            </div>

            <ul className="mt-4 space-y-2">
              {entries.map((entry) => {
                const isHighlight = highlightPosition != null && entry.position === highlightPosition;
                return (
                  <li
                    key={`${entry.position}-${entry.guestName}`}
                    ref={(el) => {
                      if (el && isHighlight) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    className={`rounded-xl border bg-white p-4 ${
                      isHighlight ? 'border-primary-500 ring-2 ring-primary-200' : 'border-gray-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <span className="font-medium text-gray-900">
                          #{entry.position} {entry.guestName || '—'}
                        </span>
                        <span className="ml-2 text-sm text-gray-500">
                          Party of {entry.partySize ?? 1}
                        </span>
                      </div>
                      <span className="text-sm font-medium text-gray-700">
                        ~{entry.estimatedWaitMinutes} min
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
