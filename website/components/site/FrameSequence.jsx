'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import manifest from '../../public/frames/manifest.json';
import { nextStep, sequenceFrames } from '../../lib/frameSequence';
import JourneyRail from './JourneyRail';
import JourneySteps from './JourneySteps';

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
 *
 * `journeys` (sequence id → steps) comes from the page's content; plain step dots appear for any sequence it has no journey for.
 */
/* Half-width of the rect the container transform opens from, as a fraction of
   the frame. ASPECT converts it to the vertical axis so the opening rect stays
   roughly square on a 16:9 frame instead of stretching into a letterbox. */
const HALF = 0.085;
const ASPECT = 16 / 9;

/* The stage is sized by what was photographed: a desktop screen, a phone or a
   counter tablet. Portrait shapes also change the layout — the steps go beside
   the frame rather than under it, because a phone frame leaves a column free
   and a 16:9 frame does not. */
const STAGE = {
  wide: 'rb-stage',
  phone: 'rb-stage rb-stage-phone',
  tablet: 'rb-stage rb-stage-tablet',
};

/**
 * The touch impression: a prompt, then ripple rings and a pointer landing on
 * the control the next frame acts on. Its position comes from the capture,
 * which measured the real element, so it stays on target when the app's
 * layout moves.
 */
function TapIndicator({ hotspot, cta, dwell }) {
  if (!hotspot) return null;
  // Flip the prompt to the other side when the tap point is near an edge, so
  // the label never hangs off the frame.
  const above = hotspot.y > 0.72;
  const nudgeX = hotspot.x > 0.82 ? '-100%' : hotspot.x < 0.18 ? '0%' : '-50%';
  return (
    <div
      className="rb-tap"
      style={{ left: `${hotspot.x * 100}%`, top: `${hotspot.y * 100}%`, '--rb-dwell': `${dwell}ms` }}
      aria-hidden="true"
    >
      {cta && (
        <span
          className="rb-tap-hint absolute whitespace-nowrap rounded-full bg-ink/90 px-2.5 py-1 text-[11px] font-medium text-cream shadow-lg ring-1 ring-white/15"
          style={{
            left: '50%',
            [above ? 'bottom' : 'top']: '62px',
            transform: `translateX(${nudgeX})`,
          }}
        >
          {cta}
        </span>
      )}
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

export default function FrameSequence({
  sequence,
  interval = 3800,
  priority = false,
  className = '',
  shape = 'wide',
  intro = null,
  mobileSequence = null,
  mirror = false,
  journeys,
}) {
  /**
   * A 1600px capture scaled into a 360px column renders its text at about five
   * pixels, so the two desktop sequences have phone-captured twins. The swap
   * happens on the client rather than in CSS: rendering both sets would put
   * twice the images in the DOM, and CSS cannot choose between two different
   * aspect ratios without the container jumping. Server-rendering the desktop
   * set and correcting after mount is safe here because every sequence sits
   * below the fold and holds its frames back until scrolled to anyway.
   */
  const [small, setSmall] = useState(false);
  useEffect(() => {
    if (!mobileSequence) return undefined;
    const mq = window.matchMedia('(max-width: 720px)');
    const sync = () => setSmall(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [mobileSequence]);

  const activeSequence = small && mobileSequence ? mobileSequence : sequence;
  const activeShape = small && mobileSequence ? 'phone' : shape;
  const frames = sequenceFrames(manifest, activeSequence);
  // A sequence without a declared journey falls back to plain step dots, so
  // adding a new sequence never renders a half-built rail.
  const declared = journeys?.[activeSequence];
  const journey = declared?.length === frames.length ? declared : null;
  const [rawStep, setStep] = useState(0);
  // A mobile twin can have fewer frames than the sequence it replaces, so a
  // swap mid-cycle would otherwise leave the index past the end of the array.
  const step = Math.min(rawStep, frames.length - 1);
  // How this frame arrives, and therefore how the last one leaves. Defaults to
  // a plain fade so an undeclared sequence still animates sanely.
  const enter = journey?.[step]?.enter ?? 'fade';
  const [prev, setPrev] = useState(-1);
  const [paused, setPaused] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  // Only the first frame of a sequence is in the DOM until the section has
  // been reached once. `loading="lazy"` alone was not enough: Chrome's
  // lazy-load margin is generous on a fast connection, and a first load was
  // pulling 489KB — nearly every frame on a 9,000px page — for sections most
  // visitors never scroll to.
  const [reached, setReached] = useState(false);
  const [reduced, setReduced] = useState(false);
  const hostRef = useRef(null);

  const goTo = (next) => setStep((current) => {
    setPrev(current);
    return next;
  });

  // Swapping to the other set restarts the story rather than dropping the
  // visitor into the middle of it.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setStep(0);
      setPrev(-1);
    });
    return () => cancelAnimationFrame(frame);
  }, [activeSequence]);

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
      if (e.isIntersecting) setReached(true);
    }, { threshold: 0.3 });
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

  // A portrait frame leaves a column free beside it; a 16:9 frame does not.
  const beside = activeShape !== 'wide' && journey !== null;

  const stage = (
    /* Real depth, not a slide. The stage carries the perspective; each frame
       is a plane inside it that travels along Z. CSS 3D compositing is why
       this is a library-free effect — Three.js would add ~600KB and a WebGL
       context to do what the GPU already does here, on a page whose whole
       point is being light on a cheap phone. */
    <div
      className={`${STAGE[activeShape]} relative overflow-hidden border border-glassline bg-ink shadow-2xl ${
        activeShape === 'wide' ? 'rounded-2xl' : 'rounded-[1.6rem]'
      }`}
    >
      {(reached ? frames : frames.slice(0, 1)).map((f, i) => {
          const isLive = i === step;
          const isLeaving = i === prev && prev !== step;

          // The container transform opens from where the finger landed on the
          // PREVIOUS screen — that tap is what produced this one. Insets are
          // built from the measured hotspot, so the screen grows out of the
          // actual card rather than out of the middle.
          const from = frames[prev]?.hotspot;
          const clip = enter === 'open' && from
            ? {
                '--rb-cl': `${Math.max(0, from.x - HALF) * 100}%`,
                '--rb-cr': `${Math.max(0, 1 - from.x - HALF) * 100}%`,
                '--rb-ct': `${Math.max(0, from.y - HALF * ASPECT) * 100}%`,
                '--rb-cb': `${Math.max(0, 1 - from.y - HALF * ASPECT) * 100}%`,
              }
            : null;

          // Diving into a card should scale toward that card, not the centre.
          const origin = f.hotspot ? `${f.hotspot.x * 100}% ${f.hotspot.y * 100}%` : '50% 50%';

          return (
            <Image
              key={f.id}
              src={f.src}
              alt={f.alt}
              width={f.width}
              height={f.height}
              priority={priority && i === 0}
              loading={priority && i === 0 ? undefined : 'lazy'}
              sizes={activeShape === 'wide' ? '(max-width: 1040px) 92vw, 1040px' : '(max-width: 720px) 60vw, 300px'}
              style={{ transformOrigin: origin, ...(isLive ? clip : null) }}
              className={`rb-plane w-full ${i === 0 ? '' : 'absolute inset-0'} ${
                isLive ? `rb-enter-${enter}` : isLeaving ? `rb-exit-${enter}` : ''
              }`}
            />
          );
        })}
      {/* Keyed on step so the prompt and press replay from the top on every
          frame, in time with that frame's dwell. A step marked `cut` shows no
          marker at all: nothing on that screen is pressed to produce the next
          one — in the delivery run the next screen is the rider's phone — and
          a finger landing on a heading would be inventing an interaction. */}
      {!journey?.[step]?.cut && (
        <TapIndicator
          key={step}
          hotspot={frames[step].hotspot}
          cta={journey?.[step]?.cta || undefined}
          dwell={interval}
        />
      )}
    </div>
  );

  return (
    <div
      ref={hostRef}
      className={`relative ${className}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {beside ? (
        /* A portrait frame is narrow, so the section's own heading comes into
           the column beside it rather than sitting above the whole thing —
           otherwise the copy runs the full width and leaves a hole next to the
           phone. `mirror` puts the frame on the left instead, so consecutive
           portrait sections alternate rather than stacking into one rigid
           column. Placement is explicit, which is also what keeps the order
           reading heading → frame → steps when the columns collapse on a
           phone: mirroring is a desktop-only idea. */
        <div
          className={`grid gap-6 md:grid-rows-[auto_1fr] md:gap-x-14 md:gap-y-0 ${
            mirror ? 'md:grid-cols-[auto_minmax(0,1fr)]' : 'md:grid-cols-[minmax(0,1fr)_auto]'
          }`}
        >
          {intro && (
            <div className={`md:row-start-1 md:self-end ${mirror ? 'md:col-start-2' : 'md:col-start-1'}`}>{intro}</div>
          )}
          <div className={`md:row-start-1 md:row-span-2 md:self-center ${mirror ? 'md:col-start-1' : 'md:col-start-2'}`}>
            {stage}
          </div>
          <div
            className={`motion-reduce:hidden md:row-start-2 md:self-start md:pt-8 ${
              mirror ? 'md:col-start-2' : 'md:col-start-1'
            }`}
          >
            <JourneySteps
              steps={journey}
              captions={frames.map((f) => f.caption)}
              active={step}
              onSelect={goTo}
            />
          </div>
        </div>
      ) : (
        <>
          {intro && <div className="mb-7">{intro}</div>}
          {stage}
        </>
      )}

      {/* Reduced motion gets the whole narrative as text, not a frozen frame. */}
      <ol className="mt-5 hidden list-decimal space-y-1.5 pl-5 motion-reduce:block">
        {frames.map((f) => (
          <li key={f.id} className="text-sm text-mid">{f.caption}</li>
        ))}
      </ol>

      {!beside && (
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
      )}
    </div>
  );
}
