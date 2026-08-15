'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The twelve brain skills, as a bento grid.
 *
 * Deliberately typographic rather than screenshotted. The rule this page runs
 * on is that every product visual is a real capture — and these panels only
 * fill with anything worth photographing when they are pointed at a real
 * restaurant's data and a live model key. A mocked-up dashboard here would be
 * an invented UI, which is the one thing the page is not allowed to show. So
 * the skills are named, and the frames above prove the product they belong to
 * is real. Every name matches a panel that ships today.
 *
 * Nobody reads twelve descriptions. Two earlier versions asked them to — first
 * as twelve paragraphs, then as twelve paragraphs that faded in one at a time,
 * which only traded a wall of text for eleven cards of reserved empty space.
 *
 * So the cards carry nothing but a name, which is what makes twelve of them
 * scan in about three seconds, and the sentence for whichever one has your
 * attention appears in a single fixed line beneath the grid — the same
 * lit-thing-plus-caption arrangement FrameSequence already uses above. One
 * sentence visible at a time, always in the same place, nothing reflowing.
 *
 * "Churn" means nothing to a cafe owner on its own, which is why the sentences
 * still exist rather than being deleted — just not all twelve at once.
 *
 * No `.glass`. That class costs a backdrop-filter blur per element, and twelve
 * of them stacked in one grid is a real frame-rate bill on a mid-range Android
 * for an effect nobody would miss.
 */

/* One card at a time carries the accent and the caption, cycling — the same
   "here is where to look" grammar the frame sequences and the journey rail
   use, so the page has one idiom for attention rather than three. Hovering
   takes over from the cycle; it does not fight it. */
const DWELL = 2400;

const SIZES = {
  lg: 'col-span-2 lg:row-span-2',
  wide: 'col-span-2',
};

export default function BrainSkills({ skills }) {
  const [active, setActive] = useState(0);
  const [held, setHeld] = useState(null);
  const [onScreen, setOnScreen] = useState(false);
  // Sticky once true: the entrance plays when the grid is first scrolled to,
  // and does not replay every time it passes back through the viewport.
  const [arrived, setArrived] = useState(false);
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
    const io = new IntersectionObserver(([e]) => {
      setOnScreen(e.isIntersecting);
      if (e.isIntersecting) setArrived(true);
    }, { threshold: 0.15 });
    io.observe(host);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduced || !onScreen || held !== null) return undefined;
    const t = setInterval(() => setActive((i) => (i + 1) % skills.length), DWELL);
    return () => clearInterval(t);
  }, [reduced, onScreen, held, skills.length]);

  const lit = held ?? active;

  return (
    <div ref={hostRef}>
      <ul className="mt-7 grid grid-cols-2 gap-2 lg:grid-cols-4 lg:[grid-auto-flow:dense] lg:[grid-auto-rows:minmax(4.25rem,auto)]">
        {skills.map((s, i) => {
          const on = i === lit && !reduced;
          return (
            <li
              key={s.name}
              className={`${SIZES[s.size] || ''} ${arrived ? 'rb-bento-in' : 'opacity-0'}`}
              style={arrived ? { animationDelay: `${i * 40}ms` } : undefined}
            >
              {/* A real button: the grid is operable by keyboard, and focusing
                  a card captions it exactly as hovering does. */}
              <button
                type="button"
                onMouseEnter={() => setHeld(i)}
                onMouseLeave={() => setHeld(null)}
                onFocus={() => setHeld(i)}
                onBlur={() => setHeld(null)}
                aria-current={on ? 'true' : undefined}
                className={`rb-bento-card flex h-full w-full flex-col rounded-2xl border p-3.5 text-left ${
                  s.size === 'lg' ? 'rb-bento-hero' : ''
                } ${on ? 'rb-bento-on border-ember/45' : 'border-glassline hover:border-white/25'}`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <h3
                    className={`text-[15px] font-semibold tracking-[-.015em] transition-colors duration-500 sm:text-base ${
                      on ? 'text-ember' : 'text-hi'
                    }`}
                  >
                    {s.name}
                  </h3>
                  {/* Index rather than an icon. Twelve purpose-drawn glyphs for
                      twelve abstractions would have ended up generic, and a
                      running number gives the grid rhythm without pretending
                      "churn" has a picture. */}
                  <span
                    className={`shrink-0 font-mono text-[10px] tabular-nums tracking-[.1em] transition-colors duration-500 ${
                      on ? 'text-ember/70' : 'text-low/40'
                    }`}
                    aria-hidden="true"
                  >
                    {String(i + 1).padStart(2, '0')}
                  </span>
                </div>

                {/* The anchor cell is the one that carries content, which is
                    what earns it four cells. Stacked so they read as things
                    you would actually type, not as a run-on list. */}
                {s.examples && (
                  <ul className="mt-2.5 space-y-1.5">
                    {s.examples.map((q) => (
                      <li key={q} className="text-[12.5px] leading-snug text-low">
                        <span className="mr-1.5 text-ember/60" aria-hidden="true">›</span>
                        {q}
                      </li>
                    ))}
                  </ul>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      {/* Two lines of reserved height so the caption swapping between a short
          sentence and a long one never nudges the section. */}
      <p
        className="mt-4 min-h-[2.75rem] max-w-[560px] text-[13.5px] leading-relaxed text-mid transition-opacity duration-300 motion-reduce:hidden"
        aria-live="polite"
      >
        <span className="text-hi">{skills[lit].name}</span>
        {' — '}
        {skills[lit].line}
      </p>

      {/* With motion reduced there is no cycle to follow a caption through, so
          the whole set renders as text. Same call FrameSequence makes with its
          step captions: the accessible path is complete, not a frozen frame. */}
      <dl className="mt-4 hidden gap-x-8 gap-y-2 text-[13px] motion-reduce:grid sm:grid-cols-2">
        {skills.map((s) => (
          <div key={s.name}>
            <dt className="inline font-semibold text-hi">{s.name}</dt>
            <dd className="inline text-mid"> — {s.line}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
