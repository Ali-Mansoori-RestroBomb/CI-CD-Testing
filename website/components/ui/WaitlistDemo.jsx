'use client';
import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

const INITIAL_QUEUE = [
  { id: 1, name: 'Priya & family', party: 4, waitMin: 3, status: 'waiting' },
  { id: 2, name: 'Rahul M.', party: 2, waitMin: 12, status: 'waiting' },
  { id: 3, name: 'Ananya S.', party: 6, waitMin: 18, status: 'waiting' },
  { id: 4, name: 'Vikram J.', party: 3, waitMin: 25, status: 'waiting' },
  { id: 5, name: 'Sneha & Arjun', party: 2, waitMin: 32, status: 'waiting' },
];

const REJOINS = [
  { id: 6, name: 'Meera K.', party: 4, waitMin: 28 },
  { id: 7, name: 'Karan P.', party: 2, waitMin: 35 },
  { id: 8, name: 'Divya R.', party: 5, waitMin: 22 },
];

function WaitlistContent() {
  const [queue, setQueue] = useState(INITIAL_QUEUE);
  const [seated, setSeated] = useState(null);
  const [notification, setNotification] = useState(null);
  const rejoinIdx = useRef(0);

  useEffect(() => {
    const tick = setInterval(() => {
      setQueue((prev) =>
        prev.map((entry) =>
          entry.status === 'waiting' && entry.waitMin > 0
            ? { ...entry, waitMin: Math.max(0, entry.waitMin - 0.05) }
            : entry
        )
      );
    }, 50);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setQueue((prev) => {
        const first = prev.find((e) => e.status === 'waiting');
        if (!first) return prev;
        setSeated({ name: first.name, table: Math.floor(Math.random() * 8) + 1 });
        setTimeout(() => setSeated(null), 2500);
        const rejoin = REJOINS[rejoinIdx.current % REJOINS.length];
        rejoinIdx.current++;
        const remaining = prev
          .filter((e) => e.id !== first.id)
          .map((e) => ({ ...e, waitMin: Math.max(0, e.waitMin - 5) }));
        return [...remaining, { ...rejoin, id: Date.now(), status: 'waiting' }];
      });
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setQueue((prev) => {
        const waiting = prev.filter((e) => e.status === 'waiting');
        if (waiting.length >= 3) {
          setNotification(`${waiting[2].name} — you're 3rd in line!`);
          setTimeout(() => setNotification(null), 3000);
        }
        return prev;
      });
    }, 8000);
    return () => clearInterval(interval);
  }, []);

  const waiting = queue.filter((e) => e.status === 'waiting');

  return (
    <>
      {/* Header */}
      <div className="bg-gradient-to-r from-[#ea580c] to-[#f97316] px-4 sm:px-5 pt-6 sm:pt-8 pb-3 sm:pb-4 rounded-t-2xl sm:rounded-t-none">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-white font-bold text-sm sm:text-base">Live Waitlist</h4>
            <p className="text-white/70 text-[10px] sm:text-xs">The Grand Kitchen</p>
          </div>
          <div className="bg-white/20 rounded-full px-2.5 sm:px-3 py-1">
            <span className="text-white text-[10px] sm:text-xs font-semibold">{waiting.length} waiting</span>
          </div>
        </div>
      </div>

      {/* Toasts */}
      <div className="px-3 pt-2">
        <AnimatePresence>
          {seated && (
            <motion.div
              initial={{ opacity: 0, y: -15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="mb-2 rounded-lg bg-green-50 border border-green-200 px-3 py-2 flex items-center gap-2"
            >
              <span className="text-green-600 text-sm">&#10003;</span>
              <div>
                <p className="text-green-800 text-[10px] sm:text-xs font-semibold">{seated.name} seated!</p>
                <p className="text-green-600 text-[9px] sm:text-[10px]">Table {seated.table}</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {notification && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="mb-2 rounded-lg bg-orange-50 border border-orange-200 px-3 py-2 flex items-center gap-2"
            >
              <span className="text-orange-500 text-sm">&#128276;</span>
              <p className="text-orange-700 text-[10px] sm:text-xs font-medium">{notification}</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Queue */}
      <div className="px-3 py-2 space-y-1.5 sm:space-y-2 min-h-[240px] sm:min-h-[300px]">
        <AnimatePresence mode="popLayout">
          {waiting.map((entry, idx) => (
            <motion.div
              key={entry.id}
              layout
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -40, scale: 0.95 }}
              transition={{ type: 'spring', damping: 22, stiffness: 200 }}
              className="flex items-center gap-2.5 sm:gap-3 rounded-lg sm:rounded-xl bg-gray-50 border border-gray-100 px-3 sm:px-4 py-2.5 sm:py-3"
            >
              <div className={`flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full text-[10px] sm:text-xs font-bold ${
                idx === 0 ? 'bg-green-100 text-green-700'
                  : idx <= 2 ? 'bg-orange-100 text-orange-700'
                  : 'bg-gray-200 text-gray-600'
              }`}>
                #{idx + 1}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-gray-900 text-xs sm:text-sm font-semibold truncate">{entry.name}</p>
                <p className="text-gray-400 text-[9px] sm:text-[10px]">Party of {entry.party}</p>
              </div>
              <div className="text-right shrink-0">
                <p className={`text-xs sm:text-sm font-bold tabular-nums ${
                  Math.round(entry.waitMin) <= 5 ? 'text-green-600'
                    : Math.round(entry.waitMin) <= 15 ? 'text-orange-600'
                    : 'text-gray-600'
                }`}>
                  ~{Math.max(1, Math.round(entry.waitMin))}m
                </p>
                <p className="text-gray-400 text-[8px] sm:text-[10px]">est.</p>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Join CTA */}
      <div className="px-3 pb-4 sm:pb-5">
        <div className="rounded-lg sm:rounded-xl bg-gradient-to-r from-[#ea580c] to-[#f97316] px-4 py-2.5 sm:py-3 text-center">
          <p className="text-white text-xs sm:text-sm font-semibold">Join the Waitlist</p>
          <p className="text-white/70 text-[9px] sm:text-[10px]">Get notified when your table is ready</p>
        </div>
      </div>
    </>
  );
}

export default function WaitlistDemo() {
  return (
    <>
      {/* Mobile: native card look, no phone frame */}
      <div className="sm:hidden w-full rounded-2xl bg-white shadow-xl border border-gray-100 overflow-hidden">
        <WaitlistContent />
      </div>

      {/* Desktop: phone frame */}
      <div className="hidden sm:block relative w-full max-w-sm mx-auto">
        <div className="rounded-[2.5rem] border-[6px] border-gray-800 bg-gray-800 shadow-2xl overflow-hidden">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-28 h-5 bg-gray-800 rounded-b-xl z-10" />
          <div className="rounded-[2rem] overflow-hidden bg-white">
            <WaitlistContent />
          </div>
        </div>
      </div>
    </>
  );
}
