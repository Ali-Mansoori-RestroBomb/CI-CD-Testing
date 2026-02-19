import { useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { getWaitlistView, joinWaitlist, getMyWaitlistEntry } from '../api.js';

const WAITLIST_STORAGE_KEY = (rid) => `waitlist:${rid}`;
const POLL_INTERVAL_MS = 12000;

export default function WaitlistViewPage() {
  const { restaurantId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [findName, setFindName] = useState('');
  const [highlightPosition, setHighlightPosition] = useState(null);

  const [joinGuestName, setJoinGuestName] = useState('');
  const [joinPartySize, setJoinPartySize] = useState('');
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinError, setJoinError] = useState('');

  const [myEntry, setMyEntry] = useState(null);
  const [myStatus, setMyStatus] = useState(null);

  useEffect(() => {
    if (!restaurantId) {
      setLoading(false);
      setError('Invalid link');
      return;
    }
    try {
      const stored = sessionStorage.getItem(WAITLIST_STORAGE_KEY(restaurantId));
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed?.entryId && parsed?.viewToken) {
          setMyEntry({ entryId: parsed.entryId, viewToken: parsed.viewToken });
        }
      }
    } catch (_) {}
    const e = searchParams.get('e');
    const t = searchParams.get('t');
    if (e && t) {
      setMyEntry({ entryId: e, viewToken: t });
      try {
        sessionStorage.setItem(WAITLIST_STORAGE_KEY(restaurantId), JSON.stringify({ entryId: e, viewToken: t }));
      } catch (_) {}
    }
  }, [restaurantId, searchParams]);

  useEffect(() => {
    if (!restaurantId) return;
    setLoading(true);
    setError('');
    getWaitlistView(restaurantId)
      .then((res) => setData(res))
      .catch((err) => {
        setError(err.response?.data?.error || err.message || 'Failed to load waitlist');
        setData(null);
      })
      .finally(() => setLoading(false));
  }, [restaurantId]);

  const pollMyEntry = useCallback(() => {
    if (!restaurantId || !myEntry?.entryId || !myEntry?.viewToken) return;
    getMyWaitlistEntry(restaurantId, myEntry.entryId, myEntry.viewToken)
      .then((res) => setMyStatus(res))
      .catch(() => setMyStatus(null));
  }, [restaurantId, myEntry?.entryId, myEntry?.viewToken]);

  useEffect(() => {
    if (!myEntry?.entryId) return;
    pollMyEntry();
    const id = setInterval(pollMyEntry, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [myEntry?.entryId, pollMyEntry]);

  const handleJoin = (e) => {
    e.preventDefault();
    if (!restaurantId) return;
    setJoinError('');
    setJoinLoading(true);
    joinWaitlist(restaurantId, {
      guestName: joinGuestName.trim() || undefined,
      partySize: joinPartySize.trim() ? Math.max(1, Math.min(99, parseInt(joinPartySize, 10) || 1)) : undefined,
    })
      .then((res) => {
        setMyEntry({ entryId: res.entryId, viewToken: res.viewToken });
        setMyStatus({
          status: 'waiting',
          position: res.position,
          estimatedWaitMinutes: res.estimatedWaitMinutes,
        });
        try {
          sessionStorage.setItem(
            WAITLIST_STORAGE_KEY(restaurantId),
            JSON.stringify({ entryId: res.entryId, viewToken: res.viewToken })
          );
        } catch (_) {}
        setJoinGuestName('');
        setJoinPartySize('');
      })
      .catch((err) => {
        setJoinError(err.response?.data?.error || err.message || 'Failed to join waitlist');
      })
      .finally(() => setJoinLoading(false));
  };

  const handleStartOrdering = () => {
    if (myStatus?.tableToken && restaurantId) {
      navigate(`/r/${restaurantId}/t/${myStatus.tableToken}`, { replace: true });
    }
  };

  const handleClearMyEntry = () => {
    setMyEntry(null);
    setMyStatus(null);
    try {
      sessionStorage.removeItem(WAITLIST_STORAGE_KEY(restaurantId));
    } catch (_) {}
  };

  const handleFind = () => {
    if (!data?.entries?.length || !findName.trim()) {
      setHighlightPosition(null);
      return;
    }
    const name = findName.trim().toLowerCase();
    const idx = data.entries.findIndex((e) => (e.guestName || '').toLowerCase().includes(name));
    setHighlightPosition(idx >= 0 ? data.entries[idx].position : null);
  };

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-md text-center text-gray-500">Loading waitlist…</div>
      </div>
    );
  }

  if (error && !data) {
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

        {!myEntry ? (
          <>
            <div className="mt-6 rounded-xl border border-gray-200 bg-white p-4">
              <h2 className="text-base font-semibold text-gray-900">Join the waitlist</h2>
              <p className="mt-1 text-sm text-gray-500">Add your party to get in line.</p>
              <form onSubmit={handleJoin} className="mt-3 space-y-3">
                <div>
                  <label htmlFor="waitlist-name" className="block text-sm font-medium text-gray-700">
                    Your name (optional)
                  </label>
                  <input
                    id="waitlist-name"
                    type="text"
                    value={joinGuestName}
                    onChange={(e) => setJoinGuestName(e.target.value)}
                    placeholder="Name"
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="waitlist-party" className="block text-sm font-medium text-gray-700">
                    Party size
                  </label>
                  <input
                    id="waitlist-party"
                    type="number"
                    min={1}
                    max={99}
                    value={joinPartySize}
                    onChange={(e) => setJoinPartySize(e.target.value)}
                    placeholder="2"
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                {joinError && <p className="text-sm text-red-600">{joinError}</p>}
                <button
                  type="submit"
                  disabled={joinLoading}
                  className="w-full rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50"
                >
                  {joinLoading ? 'Joining…' : 'Join waitlist'}
                </button>
              </form>
            </div>

            {entries.length > 0 && (
              <>
                <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-center">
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
            {entries.length === 0 && (
              <div className="mt-6 rounded-xl border border-gray-200 bg-white p-6 text-center text-gray-500">
                No one on the waitlist right now.
              </div>
            )}
          </>
        ) : (
          <div className="mt-6 rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="text-base font-semibold text-gray-900">Your status</h2>
            {!myStatus ? (
              <p className="mt-2 text-gray-500">Loading your status…</p>
            ) : myStatus.status === 'seated' && myStatus.tableToken ? (
              <>
                <p className="mt-2 text-gray-700">
                  You&apos;re at Table {myStatus.tableNumber ?? '—'}!
                </p>
                <p className="mt-1 text-sm text-gray-500">You can start ordering now.</p>
                <button
                  type="button"
                  onClick={handleStartOrdering}
                  className="mt-4 w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-medium text-white hover:bg-primary-700"
                >
                  Start ordering
                </button>
              </>
            ) : myStatus.status === 'cancelled' ? (
              <>
                <p className="mt-2 text-gray-700">Your spot was cancelled.</p>
                <button
                  type="button"
                  onClick={handleClearMyEntry}
                  className="mt-3 text-sm font-medium text-primary-600 hover:underline"
                >
                  Join again
                </button>
              </>
            ) : (
              <>
                <p className="mt-2 text-gray-700">
                  You&apos;re #{myStatus.position ?? '—'} in line.
                </p>
                <p className="mt-1 text-sm text-gray-500">
                  Est. wait ~{myStatus.estimatedWaitMinutes ?? 0} min
                </p>
                <p className="mt-3 text-xs text-gray-400">
                  We&apos;ll notify you when your table is ready. Stay on this page.
                </p>
                <button
                  type="button"
                  onClick={handleClearMyEntry}
                  className="mt-3 text-sm text-gray-500 hover:underline"
                >
                  I didn&apos;t join / Clear
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
