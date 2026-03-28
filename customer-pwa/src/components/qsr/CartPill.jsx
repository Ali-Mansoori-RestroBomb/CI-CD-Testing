import { useState, useEffect, useRef } from 'react';

export default function CartPill({ itemCount, total, onTap }) {
  const [bumping, setBumping] = useState(false);
  const prevCountRef = useRef(itemCount);
  const [shouldEnter, setShouldEnter] = useState(false);
  const everShownRef = useRef(false);

  useEffect(() => {
    if (itemCount === 0) {
      prevCountRef.current = 0;
      everShownRef.current = false;
      setShouldEnter(false);
      return;
    }
    if (!everShownRef.current) {
      everShownRef.current = true;
      setShouldEnter(true);
      const t = setTimeout(() => setShouldEnter(false), 320);
      prevCountRef.current = itemCount;
      return () => clearTimeout(t);
    }
    if (itemCount !== prevCountRef.current) {
      setBumping(true);
      const t = setTimeout(() => setBumping(false), 200);
      prevCountRef.current = itemCount;
      return () => clearTimeout(t);
    }
  }, [itemCount]);

  if (itemCount === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-6 left-0 right-0 z-30 flex justify-center safe-area-inset-bottom">
      <button
        type="button"
        onClick={onTap}
        className={`pointer-events-auto flex items-center gap-2.5 rounded-full bg-primary-600 px-6 py-3 text-white shadow-lg transition active:scale-[0.97] ${
          bumping ? 'animate-pill-bump' : ''
        } ${shouldEnter ? 'animate-pill-enter' : ''}`}
      >
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
        </svg>
        <span className="text-sm font-semibold">
          {itemCount} {itemCount === 1 ? 'item' : 'items'} · ₹{total}
        </span>
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
    </div>
  );
}
