import { useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import { getWaitlistView, joinWaitlist, getMyWaitlistEntry, cancelWaitlistEntry } from '@/api.js';
import { subscribeWaitlistEntry } from '@/orderSocket.js';

const WAITLIST_STORAGE_KEY = (rid) => `waitlist:${rid}`;
const WAITLIST_NOTIFIED_3RD_KEY = (entryId) => `waitlist-notified-3rd-${entryId}`;
const WAITLIST_NOTIFIED_SOON_KEY = (entryId) => `waitlist-notified-soon-${entryId}`;
const POLL_INTERVAL_MS = 12000;

function vibrateWaitlist() {
  try {
    if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]);
  } catch (_) {}
}

function showWaitlistNotification(title, body) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const n = new Notification(title, {
      body,
      icon: '/favicon.svg',
      tag: 'waitlist-notify',
      requireInteraction: false,
      vibrate: [200, 100, 200],
    });
    setTimeout(() => n.close(), 8000);
  } catch (_) {}
}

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
  const [joinPhone, setJoinPhone] = useState('');
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [leaveLoading, setLeaveLoading] = useState(false);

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
    const entryId = myEntry.entryId;
    getMyWaitlistEntry(restaurantId, myEntry.entryId, myEntry.viewToken)
      .then((res) => {
        setMyStatus(res);
        if (res?.status !== 'waiting' || !entryId) return;
        const total = res.totalWaitingCount ?? 0;
        const pos = res.position ?? 0;
        const etaMin = res.estimatedWaitMinutes ?? 0;
        // Condition A: position 3 and queue has more than 3
        if (pos === 3 && total > 3) {
          try {
            if (!sessionStorage.getItem(WAITLIST_NOTIFIED_3RD_KEY(entryId))) {
              sessionStorage.setItem(WAITLIST_NOTIFIED_3RD_KEY(entryId), '1');
              vibrateWaitlist();
              showWaitlistNotification("You're almost up", "You're 3rd in line.");
            }
          } catch (_) {}
        }
        // Condition B: 1–5 minutes before
        if (etaMin >= 1 && etaMin <= 5) {
          try {
            if (!sessionStorage.getItem(WAITLIST_NOTIFIED_SOON_KEY(entryId))) {
              sessionStorage.setItem(WAITLIST_NOTIFIED_SOON_KEY(entryId), '1');
              vibrateWaitlist();
              showWaitlistNotification(
                'Table almost ready',
                `Your table is almost ready – about ${Math.round(etaMin)} min.`
              );
            }
          } catch (_) {}
        }
      })
      .catch(() => setMyStatus(null));
  }, [restaurantId, myEntry?.entryId, myEntry?.viewToken]);

  // Request notification permission when on waitlist so we can notify when 3rd or 1–5 min
  useEffect(() => {
    if (!myEntry?.entryId || typeof Notification === 'undefined') return;
    if (Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  }, [myEntry?.entryId]);

  useEffect(() => {
    if (!myEntry?.entryId) return;
    pollMyEntry();
    const id = setInterval(pollMyEntry, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [myEntry?.entryId, pollMyEntry]);

  // Real-time waitlist status (seated/cancelled); refetch on event, polling remains for position/ETA
  useEffect(() => {
    if (!myEntry?.entryId || !myEntry?.viewToken) return;
    const cleanup = subscribeWaitlistEntry(myEntry.entryId, myEntry.viewToken, () => {
      pollMyEntry();
    });
    return cleanup;
  }, [myEntry?.entryId, myEntry?.viewToken, pollMyEntry]);

  const handleJoin = (e) => {
    e.preventDefault();
    if (!restaurantId) return;
    setJoinError('');
    setJoinLoading(true);
    joinWaitlist(restaurantId, {
      guestName: joinGuestName.trim() || undefined,
      partySize: joinPartySize.trim() ? Math.max(1, Math.min(99, parseInt(joinPartySize, 10) || 1)) : undefined,
      phone: joinPhone.trim() || undefined,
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
        setJoinPhone('');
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

  const handleLeaveWaitlist = () => {
    if (!restaurantId || !myEntry?.entryId || !myEntry?.viewToken) return;
    setLeaveLoading(true);
    cancelWaitlistEntry(restaurantId, myEntry.entryId, myEntry.viewToken)
      .then(() => handleClearMyEntry())
      .catch(() => setJoinError('Failed to leave waitlist'))
      .finally(() => setLeaveLoading(false));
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
                <div>
                  <label htmlFor="waitlist-phone" className="block text-sm font-medium text-gray-700">
                    Phone (optional, for table-ready notification)
                  </label>
                  <input
                    id="waitlist-phone"
                    type="tel"
                    value={joinPhone}
                    onChange={(e) => setJoinPhone(e.target.value)}
                    placeholder="+91 or 10 digits"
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
                            {entry.waitRange?.label ?? `~${entry.estimatedWaitMinutes} min`}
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
                  {/* A band, not a single figure: the engine returns an average, and
                      quoting it to the minute reads as a promise we did not make. The
                      raw number is still in the payload for a build that predates it. */}
                  Approximate turnaround {myStatus.waitRange?.label ?? `~${myStatus.estimatedWaitMinutes ?? 0} min`}
                </p>
                <p className="mt-3 text-xs text-gray-400">
                  We&apos;ll notify you when your table is ready. Stay on this page.
                </p>
                <Link
                  to={`/r/${restaurantId}/menu-preview`}
                  className="mt-3 block text-sm font-medium text-primary-600 hover:underline"
                >
                  Browse menu while you wait
                </Link>
                <div className="mt-3 flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={leaveLoading}
                    onClick={handleLeaveWaitlist}
                    className="text-sm font-medium text-amber-600 hover:underline disabled:opacity-50"
                  >
                    {leaveLoading ? 'Leaving…' : 'Leave waitlist'}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearMyEntry}
                    className="text-sm text-gray-500 hover:underline"
                  >
                    I didn&apos;t join / Clear
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
