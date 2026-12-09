'use client';

import { useEffect, useRef, useState } from 'react';
import { ADVISOR_CARDS } from '../../data/advisorCards';

/**
 * The hero's advice card — one piece at a time, large.
 *
 * The homepage runs the same data as a staircase of small cards climbing into
 * depth. Here there is room to give one card the whole stage: the severity,
 * the rupees at stake, the sentence in the register the brain actually writes
 * in, and the button it attaches. Reading one properly does more than
 * glimpsing eight.
 *
 * Nothing here is live. The cards are curated and the section says so — see
 * the note under it, and the header on the card itself.
 */
const DWELL = 4200;

const SEVERITY = {
  urgent: { chip: 'bg-red-500/15 text-red-300', dot: 'bg-red-400' },
  acting: { chip: 'bg-ember/15 text-mesh-ember', dot: 'bg-ember' },
  done: { chip: 'bg-emerald-500/12 text-emerald-300', dot: 'bg-emerald-400' },
  info: { chip: 'bg-white/[.07] text-mid', dot: 'bg-mid' },
};

export default function BrainStream() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const [reduced, setReduced] = useState(false);
  const hostRef = useRef(null);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.3 });
    io.observe(host);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduced || paused || !onScreen) return undefined;
    const t = setInterval(() => setI((n) => (n + 1) % ADVISOR_CARDS.length), DWELL);
    return () => clearInterval(t);
  }, [reduced, paused, onScreen]);

  const card = ADVISOR_CARDS[i];
  const tone = SEVERITY[card.severity] || SEVERITY.info;

  return (
    <div
      ref={hostRef}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="glass glass-strong relative overflow-hidden rounded-3xl p-6 sm:p-7">
        <div className="flex items-center gap-2.5">
          <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} aria-hidden="true" />
          <span className="font-mono text-[10.5px] uppercase tracking-[.16em] text-low">
            Aaj kya karna hai
          </span>
        </div>

        {/* Keyed so each card re-runs the arrival rather than cross-fading in
            place — the point is that a new one has come in. */}
        <div key={card.id} className="rb-enter-modal mt-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className={`rounded-full px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[.13em] ${tone.chip}`}>
              {card.label}
            </span>
            <span className="text-[12.5px] text-low">{card.amount}</span>
          </div>

          <p className="mt-4 text-[19px] font-medium leading-[1.42] tracking-[-.015em] text-hi sm:text-[21px]">
            {card.text}
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {card.action && (
              <span className="rounded-full bg-ember-deep px-4 py-2 text-[13px] font-semibold text-hi">
                {card.action}
              </span>
            )}
            <span className="font-mono text-[11px] text-low">{card.skill}</span>
          </div>
        </div>
      </div>

      {/* Step dots — real buttons, so the stream is operable rather than just
          watchable. */}
      <div className="mt-5 flex flex-wrap justify-center gap-1.5">
        {ADVISOR_CARDS.map((c, n) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setI(n)}
            aria-current={n === i ? 'true' : undefined}
            aria-label={`Advice ${n + 1}: ${c.label}`}
            className={`h-1.5 rounded-full transition-all ${n === i ? 'w-7 bg-hi' : 'w-1.5 bg-glassline hover:bg-mid'}`}
          />
        ))}
      </div>
    </div>
  );
}
