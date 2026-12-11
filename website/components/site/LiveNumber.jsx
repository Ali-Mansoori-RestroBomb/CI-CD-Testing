'use client';
import { useEffect, useRef, useState } from 'react';
import useLiveStats from './useLiveStats';
import { liveValue } from '../../lib/liveStats';

/**
 * A headline figure that starts at its baked-in value (what the static HTML,
 * crawlers and no-JS visitors see) and glides to the live one when it arrives.
 * A stat without a liveKey just renders its value.
 */
export default function LiveNumber({ stat }) {
  const live = useLiveStats();
  const target = liveValue(stat, live);
  const [shown, setShown] = useState(stat.value);
  const from = useRef(stat.value);

  useEffect(() => {
    const start = from.current;
    if (start === target) return undefined;
    let raf;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = target;
      raf = requestAnimationFrame(() => setShown(target));
      return () => cancelAnimationFrame(raf);
    }
    const t0 = performance.now();
    const tick = (now) => {
      const t = Math.min((now - t0) / 800, 1);
      const v = Math.round(start + (target - start) * (1 - Math.pow(1 - t, 3)));
      from.current = v;
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  return <>{shown.toLocaleString('en-IN')}{stat.suffix}</>;
}
