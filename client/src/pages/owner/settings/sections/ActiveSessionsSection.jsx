/**
 * ActiveSessionsSection — list and revoke active dashboard login sessions.
 *
 * Source: original SettingsPage.jsx, inline ActiveSessions component ~30-110.
 * Gate: none (always visible under Account & plan category).
 *
 * Props: { restaurant, refetch, notify }
 *   Uses getSessions() / revokeSession() from api/sessions.js (unchanged).
 *   window.confirm preserved (matches original UX exactly).
 *
 * API:
 *   GET    /restaurants/sessions   (via getSessions)
 *   DELETE /restaurants/sessions/:id  (via revokeSession)
 *
 * ui-ux-pro-max guidance:
 *   - tabular-nums on IP/date text (number-tabular, Priority 6)
 *   - disabled Remove button during revoke (loading-buttons, Priority 2)
 *   - Graceful empty state (empty-states, Priority 8)
 *   - No emoji (no-emoji-icons, Priority 4)
 */
import { useState, useEffect } from 'react';
import { getSessions, revokeSession } from '../../../../api/sessions.js';

export default function ActiveSessionsSection() {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [revoking, setRevoking] = useState(null);

  useEffect(() => {
    getSessions()
      .then(setSessions)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleRevoke = async (sessionId) => {
    if (
      !window.confirm(
        'Remove this device? They will be signed out on their next action.',
      )
    )
      return;
    setRevoking(sessionId);
    try {
      await revokeSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.sessionId !== sessionId));
    } catch {
      alert('Failed to remove session. Try again.');
    } finally {
      setRevoking(null);
    }
  };

  if (loading) {
    return <p className="text-sm text-slate-400">Loading sessions...</p>;
  }

  if (!sessions.length) {
    return <p className="text-sm text-slate-400">No active sessions found.</p>;
  }

  // Group sessions by userId
  const grouped = sessions.reduce((acc, s) => {
    const key = s.userId;
    if (!acc[key]) acc[key] = { userName: s.userName, userRole: s.userRole, sessions: [] };
    acc[key].sessions.push(s);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      {Object.values(grouped).map((group) => (
        <div
          key={group.sessions[0].userId}
          className="rounded-lg border border-slate-200 p-4"
        >
          {/* User header */}
          <div className="mb-3 flex items-center gap-2">
            <span className="font-medium text-slate-800">{group.userName}</span>
            <span className="text-xs capitalize text-slate-400">({group.userRole})</span>
          </div>

          {/* Sessions list */}
          <div className="space-y-2">
            {group.sessions.map((s) => (
              <div key={s.sessionId} className="flex items-center justify-between text-sm">
                <div className="text-slate-600">
                  <span>{s.browser}</span>
                  <span className="mx-1">·</span>
                  <span>{s.deviceType}</span>
                  <span className="mx-1">·</span>
                  <span className="tabular-nums">{s.ip}</span>
                  <span className="mx-1">·</span>
                  <span className="tabular-nums">
                    {new Date(s.lastActive).toLocaleString()}
                  </span>
                </div>
                {s.isCurrentSession ? (
                  <span className="ml-2 shrink-0 text-xs font-medium text-green-600">
                    You
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleRevoke(s.sessionId)}
                    disabled={revoking === s.sessionId}
                    className="ml-2 shrink-0 text-xs text-red-500 hover:underline disabled:opacity-40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-red-500"
                  >
                    {revoking === s.sessionId ? 'Removing...' : 'Remove'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
