// LuckyBillCounter — small live chip showing where the lucky-bill cycle stands
// ("Lucky bill 2/3 · next FREE"). Self-contained: fetches /lucky-bill/next,
// refreshes on order sockets (settles bump the counter) + a slow poll fallback.
// Renders nothing when the feature is off for the store.
import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../api/axiosInstance.js';
import { useAuthStore } from '../store/authStore.js';
import { useSocket } from '../hooks/useSocket.js';

const GiftIcon = ({ className }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <rect x="3" y="8" width="18" height="4" rx="1" />
    <path d="M12 8v13" />
    <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
    <path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5" />
  </svg>
);

export default function LuckyBillCounter({ className = '' }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const [lucky, setLucky] = useState(null);
  const debounceRef = useRef(null);

  const load = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/lucky-bill/next`)
      .then(({ data }) => setLucky(data))
      .catch(() => {});
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  // Settles bump the counter server-side — refresh when orders change, with a
  // slow poll as fallback (e.g. a settle from another device without sockets).
  useEffect(() => {
    if (!socket) return;
    const onOrderEvent = () => {
      clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(load, 800);
    };
    socket.on('order:updated', onOrderEvent);
    return () => { clearTimeout(debounceRef.current); socket.off('order:updated', onOrderEvent); };
  }, [socket, load]);
  useEffect(() => {
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [load]);

  if (!lucky?.enabled) return null;

  const everyN = Math.max(1, Number(lucky.everyN) || 1);
  const inCycle = (Number(lucky.count) || 0) % everyN;
  const toGo = everyN - inCycle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${
        lucky.nextIsFree
          ? 'border-amber-300 bg-amber-50 text-amber-800'
          : 'border-gray-200 bg-white text-gray-600'
      } ${className}`}
      title={lucky.nextIsFree ? 'The next settled bill is FREE' : `${toGo} more bill${toGo === 1 ? '' : 's'} to the next free one`}
    >
      <GiftIcon className={lucky.nextIsFree ? 'text-amber-600' : 'text-gray-400'} />
      90th Customer {inCycle}/{everyN}
      {lucky.nextIsFree && <span className="text-amber-700">· next FREE</span>}
    </span>
  );
}
