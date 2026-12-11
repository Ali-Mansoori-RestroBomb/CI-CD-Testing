'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CharWaiter, CharCook, CharHeadChef, CharChotu } from './characters';
import { CAST, SCENE } from '../../data/chotu';

/**
 * One ticket, from the floor to the kitchen and back — played.
 *
 * ── Why a tape and not a scroll ───────────────────────────────────────────
 *
 * The thing that makes Chotu different from every other voice feature is not
 * what is said, it is *who it is said to* and *when*. A scrolling narrative
 * flattens both: every line looks like it is addressed to the reader, and the
 * gaps between them — the whole point of the re-ask policy — disappear.
 *
 * So this is closer to a sequence diagram made of people. Three lanes, time
 * running down, each line landing in the lane of whoever it was spoken to.
 * The silence beat is a real row, because the silence is the story.
 *
 * ── Audio ─────────────────────────────────────────────────────────────────
 *
 * The files in public/chotu are the actual Bulbul-rendered lines bundled in
 * the Android app, not a re-recording for the website. Only the six fixed
 * phrases have files; lines carrying live content (a dish name, a table
 * number, a number of minutes) are rendered by TTS at the moment they are
 * spoken, so there is nothing to ship. Beats without a file simply have no
 * play button rather than a silent one.
 *
 * Audio is never autoplayed, including while the tape is playing. A page that
 * starts talking is a page people close; the speaker button is per-line and
 * always a deliberate press.
 *
 * ── Motion ────────────────────────────────────────────────────────────────
 *
 * ── Why nothing is hidden ────────────────────────────────────────────────
 *
 * The tape starts fully readable and Play *emphasises* rather than reveals:
 * while it runs, beats ahead of the cursor dim and the current one is ringed.
 *
 * The first build had it the other way — beats at opacity-0 until played — and
 * a visitor who never pressed the button got a screen-and-a-half of blank page
 * where the story was. Empty rows still take their space. Revealing on play
 * also puts the whole story behind an interaction, which costs the readers who
 * skim, everyone on reduced motion, and every crawler.
 *
 * `prefers-reduced-motion` additionally hides the transport, because at that
 * point it would only take something away.
 */

const CHARS = { waiter: CharWaiter, cook: CharCook, headchef: CharHeadChef };

/** Roughly the pace of the real exchange, not the clock times on the left. */
const BEAT_MS = 2600;

const STATE_LABEL = {
  live: 'Working today',
  built: 'Built, not switched on',
  design: 'Designed, not built',
};
const STATE_CLASS = {
  live: 'border-[rgba(94,214,143,.35)] text-[#5ed68f]',
  built: 'border-[rgba(255,196,107,.35)] text-acting',
  design: 'border-glassline text-low',
};

export default function ShiftTape() {
  // Everything readable at rest; the cursor only matters while playing.
  const [shown, setShown] = useState(SCENE.length);
  const [playing, setPlaying] = useState(false);
  const [still, setStill] = useState(false);
  const audioRef = useRef(null);
  const timer = useRef(null);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      if (mq.matches) {
        setStill(true);
        setShown(SCENE.length);
        setPlaying(false);
      }
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    if (!playing) return undefined;
    if (shown >= SCENE.length) {
      const frame = requestAnimationFrame(() => setPlaying(false));
      return () => cancelAnimationFrame(frame);
    }
    timer.current = setTimeout(() => setShown((n) => n + 1), BEAT_MS);
    return () => clearTimeout(timer.current);
  }, [playing, shown]);

  const start = () => {
    setShown(0);
    setPlaying(true);
  };

  const play = useCallback((file) => {
    // One mouth on the page too: a second press stops the first line rather
    // than layering two voices, which is the same rule the product follows.
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    const el = new Audio(`/chotu/${file}.ogg`);
    audioRef.current = el;
    el.play().catch(() => {});
  }, []);

  useEffect(() => () => audioRef.current?.pause(), []);

  return (
    <div>
      {/* ── The three people ── */}
      <div className="grid grid-cols-3 gap-3 border-b border-glassline pb-5">
        {CAST.map((p) => {
          const Char = CHARS[p.char];
          return (
            <div key={p.id} className="min-w-0 text-center">
              <Char width={34} height={34} className="mx-auto text-mid" />
              <p className="mt-2 truncate text-[13px] font-semibold text-hi">{p.name}</p>
              <p className="truncate text-[11.5px] text-low">{p.where}</p>
            </div>
          );
        })}
      </div>

      {!still && (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => (playing ? setPlaying(false) : start())}
            className="inline-flex items-center gap-2 rounded-full border border-glassline px-4 py-2 text-[13px] text-hi transition-colors hover:border-ember/40"
          >
            {playing ? (
              <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><rect x="3" y="2.5" width="3.5" height="11" rx="1" /><rect x="9.5" y="2.5" width="3.5" height="11" rx="1" /></svg>
            ) : (
              <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M4 2.8v10.4a1 1 0 0 0 1.5.87l8.5-5.2a1 1 0 0 0 0-1.74L5.5 1.93A1 1 0 0 0 4 2.8Z" /></svg>
            )}
            {playing ? 'Pause' : 'Play the shift'}
          </button>
          {playing && (
            <span className="text-[12px] tabular-nums text-low">
              {Math.min(shown, SCENE.length)} of {SCENE.length}
            </span>
          )}
        </div>
      )}

      {/* ── The tape ──
          An ordered list, because it is a sequence. Each row places its bubble
          in the lane of whoever was spoken to; Chotu has no lane of his own
          because he is never in the room. */}
      <ol className="mt-6 space-y-2">
        {SCENE.map((beat, i) => {
          // Dimmed only while the tape is running — at rest every beat is lit.
          const ahead = playing && i >= shown;
          const current = playing && i === shown - 1;
          const lane = beat.from === 'chotu' ? beat.to : beat.from;
          const laneIndex = Math.max(0, CAST.findIndex((c) => c.id === lane));
          const fromChotu = beat.from === 'chotu';

          return (
            <li
              key={`${beat.t}-${beat.say}`}

              /* One lane on a phone, three from `sm`. Three columns of prose
                 in 340px is 113px each, which overflows the document — and the
                 lane is not the only thing carrying "who was spoken to", the
                 label above every line says it in words. */
              className={`grid grid-cols-[2.8rem_minmax(0,1fr)] items-start gap-3 transition-opacity duration-500 sm:grid-cols-[3.2rem_repeat(3,minmax(0,1fr))] ${ahead ? 'opacity-25' : 'opacity-100'}`}
            >
              <span className="pt-3 text-right font-mono text-[11px] tabular-nums text-low">{beat.t}</span>

              {/* An inline grid-column-start cannot be media-queried, so the
                 lane travels as a custom property and .rb-lane applies it only
                 where there are lanes to travel to. */}
              <div className="rb-lane min-w-0" style={{ '--lane': laneIndex + 2 }}>
                <div
                  className={`min-w-0 rounded-2xl border p-3.5 transition-shadow duration-300 ${
                    beat.silence
                      ? 'border-dashed border-glassline'
                      : fromChotu
                        ? 'border-ember/35 bg-glass'
                        : 'border-glassline'
                  } ${current ? 'shadow-[0_0_0_1px_var(--color-mesh-ember)]' : ''}`}
                >
                  <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[10.5px] uppercase tracking-[.1em] text-low">
                    {fromChotu ? (
                      <>
                        <CharChotu width={13} height={13} className="text-mesh-ember" />
                        <span className="text-mesh-ember">Chotu</span>
                        <span aria-hidden="true">→</span>
                        <span>{CAST.find((c) => c.id === beat.to)?.name}</span>
                      </>
                    ) : (
                      <>
                        <span>{CAST.find((c) => c.id === beat.from)?.name}</span>
                        <span aria-hidden="true">→</span>
                        <span className="text-mesh-ember">Chotu</span>
                      </>
                    )}
                  </p>

                  <p className={`mt-1.5 text-[14.5px] leading-snug ${beat.silence ? 'italic text-low' : 'text-hi'}`}>
                    {beat.say}
                  </p>

                  {beat.audio && (
                    <button
                      type="button"
                      onClick={() => play(beat.audio)}
                      className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-glassline px-2.5 py-1 text-[11.5px] text-mid transition-colors hover:border-ember/40 hover:text-hi"
                    >
                      <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M7.5 3 4.5 5.5H2.5v5h2L7.5 13V3Z" />
                        <path d="M10.5 6a3 3 0 0 1 0 4" />
                      </svg>
                      Hear it
                    </button>
                  )}

                  <p className="mt-2.5 text-[12.5px] leading-relaxed text-mid">{beat.note}</p>

                  <span className={`mt-3 inline-flex rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-[.08em] ${STATE_CLASS[beat.state]}`}>
                    {STATE_LABEL[beat.state]}
                  </span>
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="mt-6 text-[12px] leading-relaxed text-low">
        The voice you hear is the one the product ships — the same rendered lines that sit in the
        Android app, not a recording made for this page. Lines that name a dish, a table or a
        number of minutes are spoken live by the product and have no file to play here.
      </p>
    </div>
  );
}
