'use client';
import { useEffect, useRef, useState } from 'react';
import useLiveStats from './useLiveStats';
import { liveValue } from '../../lib/liveStats';

export default function StatCounter({ value, suffix = '', label, liveKey }) {
  const ref = useRef(null);
  const live = useLiveStats();
  const target = liveValue({ value, liveKey }, live);
  const [display, setDisplay] = useState(0);
  const [seen, setSeen] = useState(false);
  const current = useRef(0);

  // Count up once, when the strip scrolls into view.
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      setSeen(true);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // From whatever is on screen to the target: 0 → value on first sight, then a
  // short glide each time the live figure moves.
  useEffect(() => {
    if (!seen) return undefined;
    const start = current.current;
    if (start === target) return undefined;
    let raf;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      current.current = target;
      raf = requestAnimationFrame(() => setDisplay(target));
      return () => cancelAnimationFrame(raf);
    }
    const ms = start === 0 ? 1200 : 800;
    const t0 = performance.now();
    const tick = (now) => {
      const t = Math.min((now - t0) / ms, 1);
      const v = Math.round(start + (target - start) * (1 - Math.pow(1 - t, 3))); // ease-out cubic
      current.current = v;
      setDisplay(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seen, target]);

  return (
    /* `min-w-0` and a smaller phone size together: a grid item will not shrink
       below its content, so three columns of 36px tabular numerals pushed a
       360px page to 370 and the browser zoomed the whole design out to cope. */
    <div ref={ref} className="min-w-0 text-center">
      <div className="text-[26px] font-semibold text-hi tabular-nums sm:text-4xl md:text-5xl">
        {display.toLocaleString('en-IN')}{suffix}
      </div>
      <div className="mt-1 text-[11px] uppercase tracking-[.12em] text-low sm:text-sm sm:tracking-[.14em]">{label}</div>
    </div>
  );
}
