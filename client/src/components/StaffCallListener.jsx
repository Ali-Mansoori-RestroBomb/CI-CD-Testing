import { useEffect, useState, useRef, useCallback } from 'react';
import { useSocket } from '../hooks/useSocket.js';

const CALL_TTL_MS = 120000;

function playChime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 660;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.2);
  } catch (_) {}
}

function BellIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
      />
    </svg>
  );
}

/**
 * Listens for guest "call waiter" / "need assistance" from customer PWA (socket staff:call).
 * Toast + bell with badge and dismissible call list.
 */
export default function StaffCallListener({ restaurantId }) {
  const socket = useSocket();
  const [message, setMessage] = useState(null);
  const [pendingCalls, setPendingCalls] = useState([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const timeoutRef = useRef(null);

  const removeCall = useCallback((id) => {
    setPendingCalls((prev) => prev.filter((c) => c.id !== id));
  }, []);

  useEffect(() => {
    if (!pendingCalls.length) return;
    const tick = () => {
      const now = Date.now();
      setPendingCalls((prev) => prev.filter((c) => now - c.ts < CALL_TTL_MS));
    };
    tick();
    const id = setInterval(tick, 10000);
    return () => clearInterval(id);
  }, [pendingCalls.length]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    const onCall = (payload) => {
      if (!payload || payload.type !== 'staff_call') return;
      playChime();
      const isWaiter = payload.callType === 'waiter';
      const label = isWaiter ? 'Guest calling for service' : 'Guest needs assistance';
      const table = payload.tableNumber ?? '?';
      const text = `${label} — Table ${table}`;
      setMessage(text);
      const id = `${payload.tableSessionId || 'call'}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setPendingCalls((prev) => [{ id, text, ts: Date.now() }, ...prev].slice(0, 15));
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => setMessage(null), 10000);
    };
    socket.on('staff:call', onCall);
    return () => {
      socket.off('staff:call', onCall);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [socket, restaurantId]);

  const badgeCount = pendingCalls.length;

  return (
    <>
      <div className="pointer-events-auto fixed right-4 top-4 z-[99] flex flex-col items-end gap-2">
        <div className="relative">
          <button
            type="button"
            onClick={() => setPanelOpen((o) => !o)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-amber-200 bg-white text-amber-800 shadow-md transition hover:bg-amber-50"
            aria-label={badgeCount ? `Guest calls, ${badgeCount} active` : 'Guest calls'}
          >
            <BellIcon className="h-5 w-5" />
            {badgeCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                {badgeCount > 9 ? '9+' : badgeCount}
              </span>
            )}
          </button>
          {panelOpen && (
            <div className="absolute right-0 top-12 z-[101] w-72 max-h-64 overflow-y-auto rounded-lg border border-gray-200 bg-white py-2 shadow-lg">
              <div className="flex items-center justify-between border-b border-gray-100 px-3 pb-2">
                <span className="text-xs font-semibold text-gray-700">Guest calls</span>
                {badgeCount > 0 && (
                  <button
                    type="button"
                    className="text-xs font-medium text-primary-600 hover:underline"
                    onClick={() => setPendingCalls([])}
                  >
                    Clear all
                  </button>
                )}
              </div>
              {pendingCalls.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-gray-500">No active calls</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {pendingCalls.map((c) => (
                    <li key={c.id} className="flex items-start gap-2 px-3 py-2">
                      <p className="min-w-0 flex-1 text-xs text-gray-800">{c.text}</p>
                      <button
                        type="button"
                        className="shrink-0 text-xs text-gray-500 hover:text-gray-800"
                        onClick={() => removeCall(c.id)}
                      >
                        Dismiss
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {message && (
        <div
          className="pointer-events-auto fixed right-4 top-[4.5rem] z-[100] max-w-sm rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 shadow-lg md:top-20"
          role="alert"
        >
          <p className="text-sm font-semibold text-amber-950">{message}</p>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="mt-2 text-xs font-medium text-amber-800 underline hover:text-amber-950"
          >
            Dismiss
          </button>
        </div>
      )}

      {panelOpen && (
        <button
          type="button"
          className="fixed inset-0 z-[98] cursor-default bg-transparent"
          aria-label="Close panel"
          onClick={() => setPanelOpen(false)}
        />
      )}
    </>
  );
}
