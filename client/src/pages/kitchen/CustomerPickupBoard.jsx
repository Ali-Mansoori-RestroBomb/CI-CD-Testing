import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import { useSocket } from '../../hooks/useSocket.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';

/**
 * The board customers read while they wait, for a self-serve counter.
 *
 * Deliberately NOT `TokenDisplay` with a flag. That board is for staff: its cards
 * are buttons that dismiss a token on tap, and it prints a PAID / COLLECT badge.
 * Both are wrong here — this hangs where customers can touch it, so a tap must not
 * clear somebody's order, and a wall screen must not announce who still owes money.
 * Keeping them separate also means the counter board 9 Teas runs today carries no
 * regression risk from this.
 *
 * Shows exactly three things per order: the order number, the token, and what is
 * in it. Enough for someone to recognise their own order across a room.
 */

/** Rings once when an order first turns ready. */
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
  } catch (_) { /* a board with no audio still shows the order */ }
}

const MAX_CARDS = 12;

/** The three things a customer needs off one order. */
export function toCard(order) {
  const token = order?.tokenNumber ?? order?.orderNumber;
  if (token == null || token === '') return null;
  return {
    key: String(order._id ?? token),
    token: String(token),
    orderNumber: order.orderNumber ? String(order.orderNumber) : null,
    items: (order.items || [])
      .map((i) => ({ name: i?.name, quantity: Number(i?.quantity) || 1 }))
      .filter((i) => i.name),
  };
}

/** Counter orders only — a dine-in table is served, not collected. */
const isCounterOrder = (o) => o?.orderType === 'counter';

export default function CustomerPickupBoard() {
  const restaurant = useRestaurant();
  const restaurantId = restaurant?._id;
  const socket = useSocket();
  const [ready, setReady] = useState([]);
  const [making, setMaking] = useState([]);
  const chimed = useRef(new Set());

  const upsert = useCallback((setList, card) => {
    setList((prev) => (prev.some((c) => c.key === card.key) ? prev : [card, ...prev].slice(0, MAX_CARDS)));
  }, []);

  const handleReady = useCallback((order) => {
    if (!isCounterOrder(order)) return;
    const card = toCard(order);
    if (!card) return;
    if (!chimed.current.has(card.key)) {
      chimed.current.add(card.key);
      playPickupChime();
    }
    upsert(setReady, card);
    setMaking((prev) => prev.filter((c) => c.key !== card.key));
  }, [upsert]);

  const handleUpdated = useCallback((order) => {
    if (!isCounterOrder(order)) return;
    const card = toCard(order);
    if (!card) return;
    if (order.status === 'preparing' || order.status === 'received') {
      upsert(setMaking, card);
    } else if (order.status === 'ready') {
      handleReady(order);
    } else {
      // Collected, or cancelled — off the board either way.
      setReady((prev) => prev.filter((c) => c.key !== card.key));
      setMaking((prev) => prev.filter((c) => c.key !== card.key));
    }
  }, [upsert, handleReady]);

  // Seed from what is already in flight. Without this a screen switched on
  // mid-service sits blank until the next socket event, which on a quiet
  // afternoon can be a long time.
  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    axios
      .get(`/restaurants/${restaurantId}/orders`, {
        params: { scope: 'counter', status: 'preparing,ready', limit: MAX_CARDS * 2 },
      })
      .then(({ data }) => {
        if (cancelled) return;
        const nextReady = [];
        const nextMaking = [];
        for (const o of data?.orders || []) {
          // The request asks for scope=counter, but filter here too: the socket
          // handlers do, and a board that trusts the query string shows a dine-in
          // table as collectable the day that scope changes meaning.
          if (!isCounterOrder(o)) continue;
          const card = toCard(o);
          if (!card) continue;
          if (o.status === 'ready') { nextReady.push(card); chimed.current.add(card.key); }
          else nextMaking.push(card);
        }
        // Socket events may have landed mid-flight — never drop those.
        setReady((prev) => [...prev, ...nextReady.filter((c) => !prev.some((p) => p.key === c.key))].slice(0, MAX_CARDS));
        setMaking((prev) => [...prev, ...nextMaking.filter((c) => !prev.some((p) => p.key === c.key))].slice(0, MAX_CARDS));
      })
      .catch(() => { /* a board that cannot reach the API shows its empty state */ });
    return () => { cancelled = true; };
  }, [restaurantId]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    socket.on('order:ready', handleReady);
    socket.on('order:updated', handleUpdated);
    return () => {
      socket.off('order:ready', handleReady);
      socket.off('order:updated', handleUpdated);
    };
  }, [socket, restaurantId, handleReady, handleUpdated]);

  const heading = useMemo(() => restaurant?.name || 'Orders', [restaurant]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-gray-950 p-6 text-white">
      <h1 className="mb-5 shrink-0 text-3xl font-bold tracking-tight">{heading}</h1>

      <div className="grid min-h-0 flex-1 gap-6 lg:grid-cols-2">
        <Lane
          title="Ready to collect"
          tone="ready"
          cards={ready}
          empty="Nothing waiting"
        />
        <Lane
          title="Preparing"
          tone="making"
          cards={making}
          empty="No orders yet"
        />
      </div>
    </div>
  );
}

function Lane({ title, tone, cards, empty }) {
  const ready = tone === 'ready';
  return (
    <section className="flex min-h-0 flex-col">
      <h2 className={`mb-3 shrink-0 text-sm font-bold uppercase tracking-widest ${ready ? 'text-green-400' : 'text-blue-300'}`}>
        {title} ({cards.length})
      </h2>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {cards.map((c) => (
          <article
            key={c.key}
            className={`rounded-2xl border-2 p-4 ${ready ? 'border-green-400 bg-green-400/10' : 'border-white/15 bg-white/5'}`}
          >
            <div className="flex items-baseline gap-3">
              <span className={`font-mono text-5xl font-black leading-none ${ready ? 'text-green-300' : 'text-white'}`}>
                {c.token}
              </span>
              {c.orderNumber && c.orderNumber !== c.token && (
                <span className="font-mono text-sm text-white/50">{c.orderNumber}</span>
              )}
            </div>
            {c.items.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-lg text-white/80">
                {c.items.map((it, i) => (
                  <li key={i}>{it.quantity} × {it.name}</li>
                ))}
              </ul>
            )}
          </article>
        ))}
        {cards.length === 0 && (
          <p className="py-10 text-center text-lg text-white/30">{empty}</p>
        )}
      </div>
    </section>
  );
}
