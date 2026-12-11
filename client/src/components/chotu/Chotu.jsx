import { useEffect, useId, useState } from 'react';

/**
 * <Chotu> — the face (B6.1, #212).
 *
 * Contract C7: there is ONE Chotu. This component is it, everywhere — the pill on
 * the dashboard, the follower on the notebook page, the strip, and the same bundle
 * inside the Android WebView. Inline <svg> only: no emoji, no icon font, no <img>,
 * nothing fetched.
 *
 * Six states, and each one has to MEAN something while standing perfectly still.
 * A reader who set "reduce motion" on their phone gets the resting pose and nothing
 * else, so the meaning lives in the eyes, the mouth and the marks beside the head —
 * the animation only makes him feel alive. That is why `think` keeps its dots and
 * `listen` keeps its arcs when the movement is stripped: without them the two states
 * would be the same drawing.
 */

export const CHOTU_STATES = ['idle', 'alert', 'happy', 'think', 'listen', 'sleep'];

// Sling's own amber world — the same two accents SlingBubble.jsx already uses, so the
// face belongs to the console it sits on rather than looking bolted onto it.
const LIT = '#F5B03A';
const SKIN = '#F0722F';
const INK = '#1A1206';
const BLUSH = '#E7604A';

const LABEL = {
  idle: 'Chotu shaant baitha hai',
  alert: 'Chotu kuch batana chahta hai',
  happy: 'Chotu khush hai',
  think: 'Chotu soch raha hai',
  listen: 'Chotu sun raha hai',
  sleep: 'Chotu so raha hai',
};

const BODY = 'M32 7c13.2 0 21.5 8.4 21.5 21.2 0 5.9-.9 10.3-3 14.3C47.3 50 40.6 54.5 32 54.5S16.7 50 13.5 42.7c-2.1-4-3-8.4-3-14.3C10.5 15.4 18.8 7 32 7Z';

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

const askReducedMotion = () => {
  try {
    return !!window.matchMedia?.(REDUCED_QUERY)?.matches;
  } catch {
    return false; // an old WebView without matchMedia still gets a face, just a moving one
  }
};

function useReducedMotion() {
  const [reduced, setReduced] = useState(askReducedMotion);
  useEffect(() => {
    let mq;
    try {
      mq = window.matchMedia?.(REDUCED_QUERY);
    } catch {
      return undefined;
    }
    if (!mq) return undefined;
    const onChange = (e) => setReduced(!!e.matches);
    // Safari before 14 only has the deprecated addListener — the Android WebView
    // we ship into is new enough, but the dashboard runs on whatever is on the counter.
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange);
      else if (mq.removeListener) mq.removeListener(onChange);
    };
  }, []);
  return reduced;
}

// Two decimals is plenty of precision for a 64-unit canvas, and it keeps float
// noise like r="1.7680000000000002" out of the markup and out of the snapshots.
const n = (v) => Math.round(v * 100) / 100;

const eye = (cx, cy, rx, ry) => (
  <g>
    <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={INK} />
    <circle cx={n(cx - rx * 0.36)} cy={n(cy - ry * 0.34)} r={n(rx * 0.34)} fill="#FFF8EC" opacity="0.92" />
  </g>
);

const EYES = {
  open: <>{eye(24.5, 30, 4.4, 5.2)}{eye(39.5, 30, 4.4, 5.2)}</>,
  wide: <>{eye(24.5, 29, 5.2, 6.2)}{eye(39.5, 29, 5.2, 6.2)}</>,
  // Up-and-left, the way anyone looks when they are working something out.
  away: <>{eye(23.5, 27.5, 4.2, 5)}{eye(38.5, 27.5, 4.2, 5)}</>,
  // Arcs curving UP — the squeezed-shut grin.
  glad: (
    <g stroke={INK} strokeWidth="2.6" strokeLinecap="round" fill="none">
      <path d="M20 31.5c1.7-3.4 7.3-3.4 9 0" />
      <path d="M35 31.5c1.7-3.4 7.3-3.4 9 0" />
    </g>
  ),
  // Arcs curving DOWN — shut, not grinning.
  shut: (
    <g stroke={INK} strokeWidth="2.6" strokeLinecap="round" fill="none">
      <path d="M20 29.5c1.8 2.4 7.2 2.4 9 0" />
      <path d="M35 29.5c1.8 2.4 7.2 2.4 9 0" />
    </g>
  ),
};

const MOUTH = {
  smile: <path d="M26 39.5c2.4 2.8 9.6 2.8 12 0" stroke={INK} strokeWidth="2.6" strokeLinecap="round" fill="none" />,
  grin: <path d="M24 37c0 5 3.6 8.4 8 8.4s8-3.4 8-8.4Z" fill={INK} />,
  gasp: <circle cx="32" cy="41" r="3.1" fill={INK} />,
  flat: <path d="M28 41h8" stroke={INK} strokeWidth="2.6" strokeLinecap="round" fill="none" />,
  open: <ellipse cx="32" cy="40.5" rx="3" ry="2.4" fill={INK} />,
  tiny: <path d="M29.5 40.5c1.5 1.8 3.5 1.8 5 0" stroke={INK} strokeWidth="2.4" strokeLinecap="round" fill="none" />,
};

const BROWS = {
  up: (
    <g stroke={INK} strokeWidth="2.4" strokeLinecap="round" fill="none">
      <path d="M19.5 21.4c2.4-2.9 6.6-2.9 9 0" />
      <path d="M35.5 21.4c2.4-2.9 6.6-2.9 9 0" />
    </g>
  ),
  // One brow only — the lopsided "hmm".
  one: <path d="M18.5 21.8c2.4-2.7 6.6-2.7 9 0" stroke={INK} strokeWidth="2.4" strokeLinecap="round" fill="none" />,
};

const CHEEKS = (
  <g fill={BLUSH} opacity="0.3">
    <circle cx="18.5" cy="37" r="3.4" />
    <circle cx="45.5" cy="37" r="3.4" />
  </g>
);

// The thought trail — three dots leaving the head, biggest first.
const DOTS = (anim) => (
  <g fill={LIT}>
    <circle cx="50.5" cy="14.5" r="3.2" opacity="0.95" style={anim ? { animation: 'chotu-dot 1.5s ease-in-out infinite' } : undefined} />
    <circle cx="56.5" cy="9" r="2.3" opacity="0.82" style={anim ? { animation: 'chotu-dot 1.5s ease-in-out .25s infinite' } : undefined} />
    <circle cx="61" cy="4.5" r="1.6" opacity="0.68" style={anim ? { animation: 'chotu-dot 1.5s ease-in-out .5s infinite' } : undefined} />
  </g>
);

// Sound coming IN — arcs opening away from the head, like a cupped ear.
const WAVES = (anim) => (
  <g stroke={LIT} strokeWidth="2.2" strokeLinecap="round" fill="none">
    <path d="M52 10A4 4 0 0 1 56 14" opacity="0.95" style={anim ? { animation: 'chotu-wave 1.4s ease-in-out infinite' } : undefined} />
    <path d="M52 7A7 7 0 0 1 59 14" opacity="0.75" style={anim ? { animation: 'chotu-wave 1.4s ease-in-out .2s infinite' } : undefined} />
    <path d="M52 4A10 10 0 0 1 62 14" opacity="0.5" style={anim ? { animation: 'chotu-wave 1.4s ease-in-out .4s infinite' } : undefined} />
  </g>
);

const FACE = {
  idle: { eyes: EYES.open, mouth: MOUTH.smile, body: 'chotu-breathe 3.6s ease-in-out infinite' },
  alert: { eyes: EYES.wide, mouth: MOUTH.gasp, brows: BROWS.up, ring: true, body: 'chotu-bob .9s ease-in-out infinite' },
  happy: { eyes: EYES.glad, mouth: MOUTH.grin, cheeks: true, body: 'chotu-bounce 1.1s ease-in-out infinite' },
  think: { eyes: EYES.away, mouth: MOUTH.flat, brows: BROWS.one, dots: true },
  listen: { eyes: EYES.open, mouth: MOUTH.open, waves: true, body: 'chotu-lean 2s ease-in-out infinite' },
  sleep: { eyes: EYES.shut, mouth: MOUTH.tiny, body: 'chotu-breathe 6.4s ease-in-out infinite' },
};

const KEYFRAMES = `
@keyframes chotu-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.045)}}
@keyframes chotu-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-2.5px)}}
@keyframes chotu-bounce{0%,100%{transform:translateY(0) scale(1)}40%{transform:translateY(-3px) scale(1.05)}70%{transform:translateY(1px) scale(.98)}}
@keyframes chotu-lean{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}
@keyframes chotu-dot{0%,100%{opacity:.35;transform:translateY(1px)}50%{opacity:1;transform:translateY(-1px)}}
@keyframes chotu-wave{0%,100%{opacity:.35}50%{opacity:1}}
@keyframes chotu-ping{0%{opacity:.55;transform:scale(.92)}70%{opacity:0;transform:scale(1.12)}100%{opacity:0;transform:scale(1.12)}}
`;

export default function Chotu({
  state = 'idle',
  size = 48,
  label,
  decorative = false,
  idPrefix,
  className,
  style,
}) {
  const reduced = useReducedMotion();
  const autoId = useId();
  const uid = (idPrefix || autoId).replace(/[^A-Za-z0-9_-]/g, '');
  const skinId = `${uid}-skin`;

  const key = CHOTU_STATES.includes(state) ? state : 'idle';
  const face = FACE[key];
  const moves = !reduced;
  // Scale/rotate on an SVG group needs a box to work from, or the browser
  // measures from the viewBox origin and the face swings off its own canvas.
  const spin = { transformBox: 'fill-box', transformOrigin: 'center' };

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      style={style}
      {...(decorative ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label || LABEL[key] })}
    >
      {moves && <style>{KEYFRAMES}</style>}
      <defs>
        <radialGradient id={skinId} cx="32%" cy="26%" r="78%">
          <stop offset="0%" stopColor={LIT} />
          <stop offset="100%" stopColor={SKIN} />
        </radialGradient>
      </defs>
      {face.ring && (
        <circle
          cx="32"
          cy="31"
          r="25"
          fill="none"
          stroke={LIT}
          strokeWidth="2"
          opacity="0.5"
          style={moves ? { ...spin, animation: 'chotu-ping 1.8s ease-out infinite' } : undefined}
        />
      )}
      <g style={moves && face.body ? { ...spin, animation: face.body } : undefined}>
        <path d={BODY} fill={`url(#${skinId})`} />
        {/* A soft inner shadow along the belly so the blob reads as round, not flat. */}
        <path d={BODY} fill="none" stroke={INK} strokeOpacity="0.1" strokeWidth="2.5" />
        {face.cheeks && CHEEKS}
        {face.brows}
        {face.eyes}
        {face.mouth}
      </g>
      {face.dots && DOTS(moves)}
      {face.waves && WAVES(moves)}
    </svg>
  );
}
