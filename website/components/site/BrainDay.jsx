'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The brain as a habit, not a feature list.
 *
 * Two earlier versions of this section were an inventory — twelve skills in a
 * grid, described. That answers "what does it have" when the question a
 * restaurant owner is actually asking is "what would change about my day".
 * Every competitor has a features page and most of them now say "AI" on it;
 * none of that distinguishes anything. What distinguishes this is that it
 * turns up during service instead of waiting in a reports tab for someone to
 * remember it exists.
 *
 * So: six moments, in the order they happen, on one Tuesday. Each is a
 * capability that ships today, named quietly on the right so the claim can be
 * checked rather than just felt.
 *
 * The cycle is the point rather than decoration — it is the day passing. The
 * spine fills as it goes, which is the same progress-through-a-sequence
 * grammar the journey rails use above.
 */
const DWELL = 3000;

export default function BrainDay({ moments }) {
  const [active, setActive] = useState(0);
  const [held, setHeld] = useState(null);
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
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.2 });
    io.observe(host);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduced || !onScreen || held !== null) return undefined;
    const t = setInterval(() => setActive((i) => (i + 1) % moments.length), DWELL);
    return () => clearInterval(t);
  }, [reduced, onScreen, held, moments.length]);

  const lit = held ?? active;

  return (
    <ol ref={hostRef} className="relative mt-7">
      {moments.map((m, i) => {
        // Everything reads as "already happened" up to the current moment, so
        // the list is a day in progress rather than six equal bullet points.
        const done = i <= lit;
        const on = i === lit && !reduced;
        const last = i === moments.length - 1;
        return (
          <li key={m.time} className="relative">
            <button
              type="button"
              onMouseEnter={() => setHeld(i)}
              onMouseLeave={() => setHeld(null)}
              onFocus={() => setHeld(i)}
              onBlur={() => setHeld(null)}
              aria-current={on ? 'step' : undefined}
              className="group flex w-full items-start gap-4 py-3 text-left sm:gap-6"
            >
              {/* The clock. Monospace and tabular so the times stack into a
                  column instead of jittering as the digits change. */}
              <span
                className={`w-11 shrink-0 pt-0.5 font-mono text-[11.5px] tabular-nums tracking-[.04em] transition-colors duration-500 sm:w-12 ${
                  on ? 'text-ember' : done && !reduced ? 'text-mid' : 'text-low'
                }`}
              >
                {m.time}
              </span>

              {/* The spine, and the marker that walks down it. */}
              <span className="relative flex shrink-0 flex-col items-center self-stretch" aria-hidden="true">
                <span
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ring-4 transition-all duration-500 ${
                    on
                      ? 'scale-125 bg-ember ring-ember/15'
                      : done && !reduced
                        ? 'bg-mid ring-transparent'
                        : 'bg-glassline ring-transparent'
                  }`}
                />
                {!last && (
                  <span
                    className={`mt-1 w-px flex-1 transition-colors duration-500 ${
                      i < lit && !reduced ? 'bg-ember/40' : 'bg-glassline'
                    }`}
                  />
                )}
              </span>

              <span className="min-w-0 pb-1">
                <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span
                    className={`text-[15px] font-semibold tracking-[-.015em] transition-colors duration-500 ${
                      on ? 'text-hi' : done && !reduced ? 'text-hi' : 'text-mid'
                    }`}
                  >
                    {m.label}
                  </span>
                  {/* Names the capability so the moment can be checked against
                      the product, without turning the line into a feature. */}
                  <span
                    className={`text-[10.5px] uppercase tracking-[.13em] transition-colors duration-500 ${
                      on ? 'text-ember/80' : 'text-low/70'
                    }`}
                  >
                    {m.skill}
                  </span>
                </span>
                <span className="mt-1 block max-w-[52ch] text-[13.5px] leading-relaxed text-mid">
                  {m.line}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
