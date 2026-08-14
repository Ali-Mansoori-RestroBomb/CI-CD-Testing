'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import manifest from '../../public/frames/manifest.json';
import { nextStep, sequenceFrames } from '../../lib/frameSequence';
import { JOURNEYS } from '../../data/journeys';
import JourneyRail from './JourneyRail';

/**
 * Cross-fades real product captures to narrate a flow.
 *
 * Only advances while on screen — an off-screen sequence must not burn CPU
 * on a page that carries several of them. Under prefers-reduced-motion it
 * does not auto-advance at all: the first frame renders statically and every
 * caption renders as a visible ordered list, so the narrative is fully
 * readable without motion rather than merely frozen.
 *
 * Frames are shown as captured — never recoloured or tinted to match the dark
 * page. The border and shadow do the reconciling; a darkened screenshot is no
 * longer a screenshot of the product.
 */
/**
 * The touch impression: ripple rings and a pointer landing on the control the
 * next frame acts on. Its position comes from the capture, which measured the
 * real element, so it stays on target when the app's layout moves.
 */
function TapIndicator({ hotspot }) {
  if (!hotspot) return null;
  return (
    <div
      className="rb-tap"
      style={{ left: `${hotspot.x * 100}%`, top: `${hotspot.y * 100}%` }}
      aria-hidden="true"
    >
      <svg width="96" height="96" viewBox="0 0 96 96" fill="none">
        <circle className="rb-tap-ring" cx="48" cy="48" r="30" stroke="#d35224" strokeWidth="2.5" opacity="0" />
        <circle className="rb-tap-ring rb-tap-ring-2" cx="48" cy="48" r="30" stroke="#d35224" strokeWidth="1.5" opacity="0" />
        <circle className="rb-tap-dot" cx="48" cy="48" r="13" fill="#d35224" opacity="0" />
        <circle className="rb-tap-dot" cx="48" cy="48" r="13" stroke="#fff" strokeWidth="2" opacity="0" />
        <g className="rb-tap-cursor" transform="translate(50 50)" opacity="0">
          <path
            d="M0 0 L0 17 L4.2 13.2 L7 19.4 L10.4 17.9 L7.6 11.8 L13 11.4 Z"
            fill="#111"
            stroke="#fff"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </div>
  );
}

export default function FrameSequence({ sequence, interval = 3800, priority = false, className = '' }) {
  const frames = sequenceFrames(manifest, sequence);
  // A sequence without a declared journey falls back to plain step dots, so
  // adding a new sequence never renders a half-built rail.
  const declared = JOURNEYS[sequence];
  const journey = declared?.length === frames.length ? declared : null;
  const [step, setStep] = useState(0);
  const [prev, setPrev] = useState(-1);
  const [paused, setPaused] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const [reduced, setReduced] = useState(false);
  const hostRef = useRef(null);

  const goTo = (next) => setStep((current) => {
    setPrev(current);
    return next;
  });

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
    if (reduced || paused || !onScreen || frames.length < 2) return undefined;
    const t = setInterval(() => setStep((s) => {
      setPrev(s);
      return nextStep(s, frames.length);
    }), interval);
    return () => clearInterval(t);
  }, [reduced, paused, onScreen, frames.length, interval]);

  if (frames.length === 0) return null;

  return (
    <div
      ref={hostRef}
      className={`relative ${className}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {/* Real depth, not a slide. The stage carries the perspective; each frame
          is a plane inside it that travels along Z. CSS 3D compositing is why
          this is a library-free effect — Three.js would add ~600KB and a WebGL
          context to do what the GPU already does here, on a page whose whole
          point is being light on a cheap phone. */}
      <div className="rb-stage relative overflow-hidden rounded-2xl border border-glassline bg-ink shadow-2xl">
        {frames.map((f, i) => {
          // Anchoring on the measured hotspot is what makes the move read as
          // "we went into the thing that was tapped" rather than a generic zoom.
          const origin = f.hotspot ? `${f.hotspot.x * 100}% ${f.hotspot.y * 100}%` : '50% 50%';
          const state =
            i === step ? 'rb-plane-live'
              : i === prev ? 'rb-plane-exit'
                : 'rb-plane-wait';
          return (
            <Image
              key={f.id}
              src={f.src}
              alt={f.alt}
              width={f.width}
              height={f.height}
              priority={priority && i === 0}
              loading={priority && i === 0 ? undefined : 'lazy'}
              sizes="(max-width: 1040px) 92vw, 1040px"
              style={{ transformOrigin: origin }}
              className={`rb-plane w-full ${i === 0 ? '' : 'absolute inset-0'} ${state}`}
            />
          );
        })}
        {/* Keyed on step so the tap replays from the top on every frame. */}
        <TapIndicator key={step} hotspot={frames[step].hotspot} />
      </div>

      {/* Reduced motion gets the whole narrative as text, not a frozen frame. */}
      <ol className="mt-5 hidden list-decimal space-y-1.5 pl-5 motion-reduce:block">
        {frames.map((f) => (
          <li key={f.id} className="text-sm text-mid">{f.caption}</li>
        ))}
      </ol>

      <div className="motion-reduce:hidden">
        <p className="mt-4 text-center text-[13.5px] text-mid" aria-live="polite">{frames[step].caption}</p>

        {journey ? (
          <JourneyRail steps={journey} active={step} onSelect={goTo} />
        ) : (
          <div className="mt-5 flex justify-center gap-1.5">
            {frames.map((f, i) => (
              <button
                key={f.id}
                type="button"
                onClick={() => goTo(i)}
                aria-current={i === step ? 'step' : undefined}
                aria-label={`Step ${i + 1}: ${f.caption}`}
                className={`h-1.5 rounded-full transition-all ${i === step ? 'w-7 bg-hi' : 'w-1.5 bg-glassline hover:bg-mid'}`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
