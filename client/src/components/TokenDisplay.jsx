import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../api/axiosInstance.js';
import { useAuthStore } from '../store/authStore.js';
import { useSocket } from '../hooks/useSocket.js';
import Button from './ui/Button.jsx';

function playPickupChime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const now = ctx.currentTime;

    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = freq;
      osc.type = 'sine';
      const start = now + i * 0.15;
      gain.gain.setValueAtTime(0.2, start);
      gain.gain.exponentialRampToValueAtTime(0.01, start + 0.3);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  } catch (_) {}
}

const MAX_TOKENS = 20;

/** Paid state of a counter order for the token board: 'paid' | 'collect'. */
export function tokenPaidState(order) {
  return order?.payment?.status === 'paid' ? 'paid' : 'collect';
}

export default function TokenDisplay({ fullScreen = false }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const [readyTokens, setReadyTokens] = useState([]);
  const [makingTokens, setMakingTokens] = useState([]);
  const lastChimedRef = useRef(new Set());

  const handleOrderReady = useCallback((order) => {
    if (order?.orderType !== 'counter') return;
    const token = order.tokenNumber || order.orderNumber;
    if (!token) return;
    const isTakeaway = order.isTakeaway === true;
    if (!lastChimedRef.current.has(token)) {
      lastChimedRef.current.add(token);
      playPickupChime();
    }
    setReadyTokens((prev) => {
      if (prev.some((t) => t.token === token)) return prev;
      return [{ token, isTakeaway, at: Date.now(), selfOrder: order.intake === 'self_qr', paid: tokenPaidState(order) === 'paid' }, ...prev].slice(0, MAX_TOKENS);
    });
    setMakingTokens((prev) => prev.filter((t) => t.token !== token));
  }, []);

  const handleOrderUpdated = useCallback((order) => {
    if (order?.orderType !== 'counter') return;
    const token = order.tokenNumber || order.orderNumber;
    if (!token) return;
    const isTakeaway = order.isTakeaway === true;
    if (order.status === 'preparing') {
      setMakingTokens((prev) => {
        if (prev.some((t) => t.token === token)) return prev;
        return [{ token, isTakeaway, at: Date.now(), selfOrder: order.intake === 'self_qr', paid: tokenPaidState(order) === 'paid' }, ...prev].slice(0, MAX_TOKENS);
      });
    } else if (order.status === 'served' || order.status === 'delivered') {
      setReadyTokens((prev) => prev.filter((t) => t.token !== token));
      setMakingTokens((prev) => prev.filter((t) => t.token !== token));
    }
  }, []);

  // Seed with the counter orders already in flight — without this, opening the
  // board mid-day starts blank until the next socket event.
  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    axios
      .get(`/restaurants/${restaurantId}/orders`, {
        params: { scope: 'counter', status: 'preparing,ready', limit: MAX_TOKENS * 2 },
      })
      .then(({ data }) => {
        if (cancelled) return;
        const making = [];
        const ready = [];
        for (const o of data?.orders || []) {
          const token = o.tokenNumber || o.orderNumber;
          if (!token) continue;
          const entry = { token, isTakeaway: o.isTakeaway === true, at: Date.now(), selfOrder: o.intake === 'self_qr', paid: tokenPaidState(o) === 'paid' };
          if (o.status === 'ready') { ready.push(entry); lastChimedRef.current.add(token); }
          else if (o.status === 'preparing') making.push(entry);
        }
        // Socket events may have landed while the fetch was in flight — keep those.
        setReadyTokens((prev) => {
          const seen = new Set(prev.map((t) => t.token));
          return [...prev, ...ready.filter((t) => !seen.has(t.token))].slice(0, MAX_TOKENS);
        });
        setMakingTokens((prev) => {
          const seen = new Set(prev.map((t) => t.token));
          return [...prev, ...making.filter((t) => !seen.has(t.token))].slice(0, MAX_TOKENS);
        });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [restaurantId]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    socket.on('order:ready', handleOrderReady);
    socket.on('order:updated', handleOrderUpdated);
    return () => {
      socket.off('order:ready', handleOrderReady);
      socket.off('order:updated', handleOrderUpdated);
    };
  }, [socket, restaurantId, handleOrderReady, handleOrderUpdated]);

  const dismiss = (token) => {
    setReadyTokens((prev) => prev.filter((t) => t.token !== token));
  };

  if (readyTokens.length === 0 && makingTokens.length === 0 && !fullScreen) return null;

  const containerClass = fullScreen
    ? 'fixed inset-0 z-50 flex flex-col bg-gray-900 p-6'
    : 'rounded-xl border border-gray-200 bg-white p-4 shadow-card';

  return (
    <div className={containerClass}>
      {fullScreen && (
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-white">Pickup Board</h1>
        </div>
      )}

      {readyTokens.length > 0 && (
        <div className={fullScreen ? 'mb-6' : 'mb-3'}>
          <p className={`mb-2 text-xs font-semibold uppercase tracking-wider ${fullScreen ? 'text-green-400' : 'text-green-600'}`}>
            Ready for pickup
          </p>
          <div className="flex flex-wrap gap-3">
            {readyTokens.map((t) => (
              <button
                key={t.token}
                onClick={() => dismiss(t.token)}
                className={`flex flex-col items-center justify-center rounded-xl border-2 border-green-400 bg-green-50 transition hover:bg-green-100 ${
                  fullScreen ? 'h-28 w-28' : 'h-20 w-20'
                }`}
              >
                <span className={`font-bold text-green-700 ${fullScreen ? 'text-4xl' : 'text-2xl'}`}>
                  #{t.token}
                </span>
                <span className="mt-0.5 text-[10px] text-green-600">READY</span>
                {t.selfOrder && (
                  <span className={`mt-0.5 rounded-full px-1.5 text-[9px] font-bold ${t.paid ? 'bg-green-200 text-green-800' : 'bg-amber-200 text-amber-800'}`}>
                    {t.paid ? 'PAID' : 'COLLECT'}
                  </span>
                )}
                {t.isTakeaway && (
                  <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Takeaway" className="mt-0.5 text-green-600">
                    <path d="M16.5 9.4 7.55 4.24" /><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><path d="M3.27 6.96 12 12.01l8.73-5.05" /><path d="M12 22.08V12" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {makingTokens.length > 0 && (
        <div>
          <p className={`mb-2 text-xs font-semibold uppercase tracking-wider ${fullScreen ? 'text-blue-400' : 'text-blue-600'}`}>
            Making
          </p>
          <div className="flex flex-wrap gap-2">
            {makingTokens.map((t) => (
              <div
                key={t.token}
                className={`flex flex-col items-center justify-center rounded-lg border border-blue-200 bg-blue-50 ${
                  fullScreen ? 'h-16 w-16' : 'h-12 w-12'
                }`}
              >
                <span className={`font-semibold text-blue-700 ${fullScreen ? 'text-xl' : 'text-sm'}`}>
                  #{t.token}
                </span>
                {t.selfOrder && !t.paid && (
                  <span className="rounded-full bg-amber-200 px-1 text-[8px] font-bold text-amber-800">COLLECT</span>
                )}
                {t.isTakeaway && (
                  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Takeaway" className="text-blue-600">
                    <path d="M16.5 9.4 7.55 4.24" /><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><path d="M3.27 6.96 12 12.01l8.73-5.05" /><path d="M12 22.08V12" />
                  </svg>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {fullScreen && readyTokens.length > 0 && (
        <div className="mt-auto border-t border-gray-700 pt-4 text-center text-xl text-gray-300">
          Now serving token {readyTokens.map((t) => `#${t.token}`).join(' and ')}
        </div>
      )}

      {fullScreen && readyTokens.length === 0 && makingTokens.length === 0 && (
        <div className="flex flex-1 items-center justify-center">
          <p className="text-xl text-gray-500">No counter orders right now</p>
        </div>
      )}
    </div>
  );
}
