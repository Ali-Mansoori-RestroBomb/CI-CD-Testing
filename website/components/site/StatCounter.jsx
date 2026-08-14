'use client';
import { useEffect, useRef, useState } from 'react';

export default function StatCounter({ value, suffix = '', label }) {
  const ref = useRef(null);
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      if (reduced) { setDisplay(value); return; }
      const start = performance.now();
      const tick = (now) => {
        const t = Math.min((now - start) / 1200, 1);
        setDisplay(Math.round(value * (1 - Math.pow(1 - t, 3)))); // ease-out cubic
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, [value]);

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
