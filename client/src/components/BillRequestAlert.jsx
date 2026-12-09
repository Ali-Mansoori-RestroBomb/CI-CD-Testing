import { useState, useEffect, useCallback } from 'react';
import axios from '../api/axiosInstance.js';
import { useSocket } from '../hooks/useSocket.js';

function tableLabel(req) {
  if (req.tableLabel?.trim()) return `Table ${req.tableNumber} (${req.tableLabel})`;
  return `Table ${req.tableNumber}`;
}

export default function BillRequestAlert({ restaurantId, roles = ['owner', 'manager', 'supervisor', 'cashier'], userRole }) {
  const socket = useSocket();
  const [requests, setRequests] = useState([]);
  const [acknowledging, setAcknowledging] = useState(new Set());

  const fetchRequests = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/bill-requests`)
      .then(({ data }) => setRequests(data.requests || []))
      .catch(() => setRequests([]));
  }, [restaurantId]);

  useEffect(() => {
    fetchRequests();
    const interval = setInterval(fetchRequests, 20000);
    return () => clearInterval(interval);
  }, [fetchRequests]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    const playBillRequestSound = () => {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.frequency.value = 880;
        osc.type = 'sine';
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.15);
      } catch (_) {}
    };
    const onRequested = (payload) => {
      playBillRequestSound();
      setRequests((prev) => {
        const key = payload.sessionId?.toString?.() ?? payload.sessionId;
        if (prev.some((r) => (r.sessionId?.toString?.() ?? r.sessionId) === key)) return prev;
        return [
          ...prev,
          {
            sessionId: payload.sessionId,
            tableId: payload.tableId,
            tableNumber: payload.tableNumber,
            tableLabel: payload.tableLabel,
            requestedAt: payload.requestedAt,
          },
        ].sort((a, b) => new Date(a.requestedAt || 0) - new Date(b.requestedAt || 0));
      });
    };
    const onAcknowledged = (payload) => {
      const key = payload.sessionId?.toString?.() ?? payload.sessionId;
      setRequests((prev) => prev.filter((r) => (r.sessionId?.toString?.() ?? r.sessionId) !== key));
    };
    socket.on('bill:requested', onRequested);
    socket.on('bill:acknowledged', onAcknowledged);
    return () => {
      socket.off('bill:requested', onRequested);
      socket.off('bill:acknowledged', onAcknowledged);
    };
  }, [socket, restaurantId]);

  const handleAcknowledge = (sessionId) => {
    if (!restaurantId || acknowledging.has(sessionId)) return;
    setAcknowledging((s) => new Set(s).add(sessionId));
    axios
      .patch(`/restaurants/${restaurantId}/bill-requests/${sessionId}/acknowledge`)
      .then(() => {
        setRequests((prev) => prev.filter((r) => (r.sessionId?.toString?.() ?? r.sessionId) !== sessionId));
      })
      .finally(() => setAcknowledging((s) => {
        const next = new Set(s);
        next.delete(sessionId);
        return next;
      }));
  };

  if (!roles.includes(userRole) || !restaurantId || requests.length === 0) return null;

  return (
    <>
      {/* Red pulse border around viewport */}
      <div
        className="pointer-events-none fixed inset-0 z-[100] animate-bill-pulse rounded-[20px] border-4 border-red-500"
        style={{ margin: 4, boxShadow: '0 0 30px 4px rgba(239,68,68,0.3)' }}
        aria-hidden
      />
      {/* Overlay backdrop */}
      <div className="fixed inset-0 z-[101] bg-black/40" aria-hidden />
      {/* Modal */}
      <div
        className="fixed inset-0 z-[102] flex items-center justify-center p-4"
        role="alertdialog"
        aria-labelledby="bill-request-title"
        aria-modal="true"
      >
        <div className="relative w-full max-w-md rounded-2xl border-4 border-red-500 bg-white p-6 shadow-xl ring-4 ring-red-500/30">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-100 text-2xl" aria-hidden>
              📋
            </span>
            <div>
              <h2 id="bill-request-title" className="text-xl font-bold text-gray-900">
                {requests.length === 1 ? 'Table asked for bill' : `${requests.length} tables asked for bill`}
              </h2>
              <p className="text-sm text-gray-600">
                {requests.length === 1
                  ? tableLabel(requests[0]) + ' — acknowledge when bill is sent'
                  : 'Oldest first — tap OK when bill is sent'}
              </p>
            </div>
          </div>
          <ul className="space-y-3">
            {requests.map((req) => {
              const sid = req.sessionId?.toString?.() ?? req.sessionId;
              const isAcknowledging = acknowledging.has(sid);
              return (
                <li
                  key={sid}
                  className="flex items-center justify-between gap-3 rounded-xl border-2 border-amber-200 bg-amber-50/80 py-3 px-4"
                >
                  <span className="font-semibold text-gray-900">{tableLabel(req)}</span>
                  <button
                    type="button"
                    onClick={() => handleAcknowledge(sid)}
                    disabled={isAcknowledging}
                    className="shrink-0 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
                  >
                    {isAcknowledging ? '…' : 'OK'}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </>
  );
}
