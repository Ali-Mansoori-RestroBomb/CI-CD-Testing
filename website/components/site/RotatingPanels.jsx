'use client';
import { useEffect, useState } from 'react';
import { PANELS } from './panels';

/**
 * Rotating stack of product panels for the hero. Cross-fades through a set of
 * mock UI screens on a transparent background so the gradient ribbon shows
 * behind. Pauses / shows a single panel under prefers-reduced-motion.
 */
const ORDER = ['pos', 'qr', 'kds', 'inventory', 'ai'];

export default function RotatingPanels() {
  const [i, setI] = useState(0);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const id = setInterval(() => setI((p) => (p + 1) % ORDER.length), 3200);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="relative mx-auto w-full max-w-md panel-float">
      {ORDER.map((key, idx) => {
        const Panel = PANELS[key];
        const active = idx === i;
        return (
          <div
            key={key}
            className={`transition-all duration-700 ${active ? 'opacity-100 relative z-10 translate-y-0' : 'opacity-0 absolute inset-0 z-0 translate-y-3 pointer-events-none'}`}
          >
            <Panel />
          </div>
        );
      })}
      {/* dots */}
      <div className="mt-5 flex justify-center gap-1.5">
        {ORDER.map((key, idx) => (
          <span key={key} className={`h-1.5 rounded-full transition-all ${idx === i ? 'w-5 bg-ink' : 'w-1.5 bg-ink/20'}`} />
        ))}
      </div>
    </div>
  );
}
