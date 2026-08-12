'use client';
import { useEffect, useRef, useState } from 'react';
import { SITE } from '../../data/site';
import { PANELS } from './panels';
import { IconArrowRight, IconCheck, IconX } from './icons';

/**
 * Interactive feature slider: a list of features on the left (click to select,
 * auto-advances), and the selected feature's Problem → Solution + a live mock
 * panel on the right. Auto-advance pauses on hover and under reduced motion.
 */
export default function FeatureSlider() {
  const items = SITE.features;
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduced = useRef(false);

  useEffect(() => {
    reduced.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  useEffect(() => {
    if (paused || reduced.current) return;
    const id = setInterval(() => setActive((p) => (p + 1) % items.length), 4200);
    return () => clearInterval(id);
  }, [paused, items.length]);

  const cur = items[active];
  const Panel = PANELS[cur.panel];

  return (
    <div
      className="grid gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16 lg:items-center"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* left: feature list */}
      <ul className="space-y-1">
        {items.map((f, i) => {
          const on = i === active;
          return (
            <li key={f.key}>
              <button
                onClick={() => setActive(i)}
                className={`w-full rounded-2xl border px-5 py-4 text-left transition-all ${
                  on ? 'glass' : 'border-transparent hover:bg-white/5'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className={`text-2xl ${on ? 'text-hi' : 'text-hi/50'}`}>{f.title}</span>
                  {f.comingSoon && (
                    <span className="rounded-full bg-hi px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-void">Coming soon</span>
                  )}
                  {!f.comingSoon && on && <IconArrowRight width={18} height={18} className="text-ember" />}
                </div>
                {on && (
                  <div className="mt-3 space-y-2 text-sm">
                    <div className="flex items-start gap-2 text-low">
                      <IconX width={16} height={16} className="mt-0.5 shrink-0" />
                      <span>{f.problem}</span>
                    </div>
                    <div className="flex items-start gap-2 text-hi">
                      <IconCheck width={16} height={16} className="mt-0.5 shrink-0 text-ember" />
                      <span className="font-medium">{f.solution}</span>
                    </div>
                  </div>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      {/* right: live panel */}
      <div className="relative">
        <div key={cur.key} className="site-reveal is-visible">
          <Panel />
        </div>
      </div>
    </div>
  );
}
