'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The three permission levels, with the medium one actually counting down.
 *
 * This is the page's one real interaction and it is not decoration: the
 * fifteen-second auto-approve is a live product behaviour
 * (`MEDIUM_AUTO_APPROVE_TIMEOUT_S` in risk_scorer.py), and letting a visitor
 * watch it tick — and stop it — explains the whole trust model faster than a
 * paragraph could. Nobody else in this market shows you what their AI is
 * allowed to do without asking, which is exactly why it is worth showing.
 *
 * The countdown only runs while the card is on screen. Press stop and it
 * stays stopped until you reset it, because a countdown that restarts itself
 * after you have stopped it is telling a different story than the product.
 */
export default function RiskLadder({ levels, escalations, footnote }) {
  return (
    <>
      <div className="mt-8 grid gap-3 lg:grid-cols-3">
        {levels.map((l) => (
          <LevelCard key={l.level} {...l} />
        ))}
      </div>

      <ul className="mt-7 space-y-2.5">
        {escalations.map((e) => (
          <li key={e} className="flex gap-3 text-[13.5px] leading-relaxed text-mid">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-ember" aria-hidden="true" />
            {e}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[12.5px] text-low">{footnote}</p>
    </>
  );
}

const TONE = {
  Low: { chip: 'bg-white/[.07] text-mid', rule: 'text-mid' },
  Medium: { chip: 'bg-ember/15 text-mesh-ember', rule: 'text-hi' },
  High: { chip: 'bg-white/[.07] text-hi', rule: 'text-hi' },
};

function LevelCard({ level, rule, detail, tools, countdown }) {
  const tone = TONE[level] || TONE.Low;
  return (
    <article className="rb-bento-card flex flex-col rounded-2xl border border-glassline p-5">
      <div className="flex items-center justify-between gap-3">
        <span className={`rounded-full px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[.14em] ${tone.chip}`}>
          {level} risk
        </span>
      </div>
      <h3 className={`mt-3.5 text-[17px] font-semibold tracking-[-.02em] ${tone.rule}`}>{rule}</h3>
      <p className="mt-2 text-[13.5px] leading-relaxed text-mid">{detail}</p>

      {countdown ? <Countdown seconds={countdown} /> : <div className="flex-1" />}

      <p className="mt-4 border-t border-glassline pt-3 font-mono text-[11px] leading-relaxed text-low">{tools}</p>
    </article>
  );
}

/** The live bit. Runs only on screen, and stays stopped once stopped. */
function Countdown({ seconds }) {
  const [left, setLeft] = useState(seconds);
  const [state, setState] = useState('idle'); // idle | running | stopped | done
  const [onScreen, setOnScreen] = useState(false);
  const [reduced, setReduced] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.6 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!onScreen || reduced || state === 'stopped' || state === 'done') return undefined;
    let frame;
    if (state === 'idle') {
      frame = requestAnimationFrame(() => setState('running'));
    }
    const t = setInterval(() => {
      setLeft((n) => {
        if (n <= 1) {
          setState('done');
          return 0;
        }
        return n - 1;
      });
    }, 1000);
    return () => {
      clearInterval(t);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [onScreen, reduced, state]);

  const reset = () => {
    setLeft(seconds);
    setState('running');
  };

  const finished = state === 'stopped' || state === 'done';

  return (
    <div ref={ref} className="mt-4 flex-1">
      <div className="rounded-xl border border-glassline bg-black/25 p-3.5">
        <p className="text-[12.5px] leading-snug text-mid">
          Turning off <span className="text-hi">Paneer Tikka</span> — stock is zero.
        </p>

        <div className="mt-3 flex items-center gap-3">
          {state === 'done' ? (
            <p className="text-[12.5px] text-mid">
              <span className="text-mesh-ember">Done.</span> It is off the menu.
            </p>
          ) : state === 'stopped' ? (
            <p className="text-[12.5px] text-mid">
              <span className="text-hi">Stopped.</span> Nothing changed.
            </p>
          ) : (
            <>
              {/* Ring rather than a bar: it reads as a timer at 40px, where a
                  progress bar just reads as a loading state. */}
              <span className="relative flex h-9 w-9 shrink-0 items-center justify-center" aria-hidden="true">
                <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90">
                  <circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-glassline" />
                  <circle
                    cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" strokeWidth="2.5"
                    className="text-ember" strokeLinecap="round"
                    strokeDasharray={2 * Math.PI * 15.5}
                    strokeDashoffset={2 * Math.PI * 15.5 * (1 - left / seconds)}
                    style={{ transition: 'stroke-dashoffset 1s linear' }}
                  />
                </svg>
                <span className="font-mono text-[12px] tabular-nums text-hi">{left}</span>
              </span>
              <span className="text-[12.5px] text-low" aria-live="off">
                {reduced ? 'Auto-approves in 15 seconds.' : 'Auto-approving…'}
              </span>
            </>
          )}

          {/* `idle` reads as Stop, not "Run it again": the countdown has not
              started only because the card is not on screen yet, and offering
              to re-run something that has never run is a lie about the state. */}
          <button
            type="button"
            onClick={() => (finished ? reset() : setState('stopped'))}
            className="ml-auto shrink-0 rounded-full border border-glassline px-3 py-1.5 text-[12px] font-medium text-hi transition-colors hover:border-white/35"
          >
            {finished ? 'Run it again' : 'Stop'}
          </button>
        </div>
      </div>
    </div>
  );
}
