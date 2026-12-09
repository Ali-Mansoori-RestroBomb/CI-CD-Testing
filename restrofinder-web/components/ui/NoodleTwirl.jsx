"use client";
import { useRef } from "react";
import { motion, useScroll, useTransform, useReducedMotion } from "framer-motion";

/**
 * NoodleTwirl — scroll-driven ramen-lift for section 2.
 * Classic ramen bowl (broth + egg + naruto + scallions) with a chopstick pair
 * angled in from the top-right. As the section scrolls through view, a full
 * bundle of noodle strands draws upward and lifts dramatically onto the
 * chopsticks (the real "pulling noodles" motion), with a gentle live wobble.
 * Deterministic geometry (no random) so SSR + client match. Pure SVG + framer.
 */

// one wavy noodle strand from the clump (top) fanning down into the broth
function strand(topX, topY, botX, botY, amp, phase) {
  const segs = 11;
  let d = `M${topX},${topY}`;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const x = topX + (botX - topX) * t + Math.sin(phase + t * 5.2) * amp * (1 - 0.25 * t);
    const y = topY + (botY - topY) * t;
    d += ` L${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return d;
}

const N = 9;
const STRANDS = Array.from({ length: N }, (_, i) => {
  const t = i / (N - 1);
  const topX = 173 + (t - 0.5) * 22;
  const botX = 146 + t * 66;
  const topY = 158 + (i % 3) * 3;
  const botY = 222 + ((i * 7) % 24);
  const amp = 4 + (i % 3) * 2.4;
  return strand(topX, topY, botX, botY, amp, i * 1.07);
});
// noodle loops draped OVER the chopsticks (the gathered clump)
const DRAPES = Array.from({ length: 7 }, (_, i) => {
  const cx = 162 + i * 8;
  const w = 15 + (i % 2) * 5;
  const h = 16 + (i % 3) * 5;
  const y = 182 - (i % 2) * 3;
  return `M${cx - w / 2},${y} C ${(cx - w / 2 + 2).toFixed(1)},${y - h} ${(cx + w / 2 - 2).toFixed(1)},${y - h} ${cx + w / 2},${y}`;
});

export default function NoodleTwirl({ progress, className = "" }) {
  const ref = useRef(null);
  const reduce = useReducedMotion();
  // Fall back to the element's own scroll if no section progress is passed in.
  const internal = useScroll({ target: ref, offset: ["start end", "end start"] });
  const p = progress ?? internal.scrollYProgress;
  // Roll the noodles across the WHOLE section: empty bowl at the start → fully
  // lifted at the end.
  const draw = useTransform(p, [0, 0.95], reduce ? [1, 1] : [0.05, 1]);
  const lift = useTransform(p, [0, 1], reduce ? [0, 0] : [26, -56]);
  const wobble = reduce
    ? {}
    : { animate: { y: [0, -5, 0], rotate: [-1.2, 1.2, -1.2] }, transition: { duration: 3.8, repeat: Infinity, ease: "easeInOut" } };

  return (
    <div ref={ref} className={`relative mx-auto w-full ${className}`}>
      <svg viewBox="0 0 340 340" className="w-full" role="img" aria-label="Chopsticks lifting a full bundle of noodles from a bowl of ramen">
        <defs>
          <radialGradient id="rf-broth" cx="0.46" cy="0.4" r="0.75">
            <stop offset="0" stopColor="#E9CE94" />
            <stop offset="1" stopColor="#C29B58" />
          </radialGradient>
          <linearGradient id="rf-bowlc" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#EFE9DB" />
            <stop offset="1" stopColor="#C9C0AB" />
          </linearGradient>
          <linearGradient id="rf-noodle" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#F9E08D" />
            <stop offset="1" stopColor="#D8A63C" />
          </linearGradient>
          <linearGradient id="rf-stick" x1="0" y1="0" x2="1" y2="0.3">
            <stop offset="0" stopColor="#B97A3C" />
            <stop offset="0.5" stopColor="#D49A56" />
            <stop offset="1" stopColor="#B97A3C" />
          </linearGradient>
          <filter id="rf-soft"><feGaussianBlur stdDeviation="16" /></filter>
          <filter id="rf-shadow"><feGaussianBlur stdDeviation="7" /></filter>
        </defs>

        {/* cast shadow + warm glow */}
        <ellipse cx="170" cy="318" rx="96" ry="16" fill="#000000" opacity="0.45" filter="url(#rf-shadow)" />
        <ellipse cx="170" cy="240" rx="140" ry="72" fill="#FF7A1A" opacity="0.18" filter="url(#rf-soft)" />

        {/* broth */}
        <ellipse cx="170" cy="196" rx="112" ry="27" fill="url(#rf-broth)" />
        <ellipse cx="170" cy="196" rx="112" ry="27" fill="none" stroke="#A07C3E" strokeOpacity="0.5" strokeWidth="2" />
        {/* noodle nest swirl + oil sheen */}
        <g fill="none" stroke="#C19A55" strokeWidth="2.5" strokeLinecap="round" opacity="0.7">
          <path d="M170,198 m-30,0 a30,12 0 1,0 60,0 a30,12 0 1,0 -60,0" />
          <path d="M170,198 m-17,0 a17,7 0 1,1 34,0 a17,7 0 1,1 -34,0" />
        </g>
        <ellipse cx="138" cy="190" rx="9" ry="3.5" fill="#F4E3B0" opacity="0.5" />
        <ellipse cx="206" cy="200" rx="7" ry="3" fill="#F4E3B0" opacity="0.4" />

        {/* toppings */}
        {/* soft-boiled egg half */}
        <g>
          <ellipse cx="132" cy="188" rx="19" ry="13" fill="#FBF3E2" />
          <path d="M114,188 a18,12 0 0 1 36,0 Z" fill="#F6EAD0" />
          <ellipse cx="132" cy="189" rx="8.5" ry="6" fill="#F2A93B" />
          <ellipse cx="132" cy="189" rx="8.5" ry="6" fill="none" stroke="#E08A2A" strokeWidth="1" />
        </g>
        {/* naruto fishcake */}
        <g transform="translate(207,186) rotate(-12)">
          <circle r="11" fill="#FBEFE9" />
          <circle r="11" fill="none" stroke="#E9D7CE" strokeWidth="1.5" />
          <path d="M0,0 m-6.5,0 a6.5,6.5 0 1,1 13,0 a3.5,3.5 0 1,1 -7,0" fill="none" stroke="#E76C97" strokeWidth="2.4" strokeLinecap="round" />
        </g>
        {/* scallions */}
        <g fill="#83BB45" stroke="#5E9130" strokeWidth="1">
          <ellipse cx="158" cy="206" rx="4" ry="2.4" />
          <ellipse cx="186" cy="205" rx="3.4" ry="2.1" transform="rotate(20 186 205)" />
          <ellipse cx="172" cy="210" rx="3.6" ry="2.2" transform="rotate(-15 172 210)" />
          <ellipse cx="150" cy="200" rx="3.2" ry="2" />
        </g>

        {/* steam */}
        {!reduce && (
          <motion.g
            stroke="#FBF6FF" strokeWidth="3" strokeLinecap="round" fill="none"
            animate={{ y: [0, -14, 0], opacity: [0.07, 0.2, 0.07] }}
            transition={{ duration: 4.4, repeat: Infinity, ease: "easeInOut" }}
          >
            <path d="M138,150 q 12,-18 0,-36 q -12,-18 0,-36" />
            <path d="M170,152 q 12,-18 0,-36 q -12,-18 0,-36" />
            <path d="M204,148 q 12,-18 0,-36 q -12,-18 0,-36" />
          </motion.g>
        )}

        {/* noodle strands diving into the broth (behind the bowl front) */}
        <motion.g style={{ y: lift }}>
          <motion.g {...wobble}>
            {STRANDS.map((d, i) => (
              <g key={i}>
                <motion.path d={d} fill="none" stroke="#A8801F" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" style={{ pathLength: draw }} opacity="0.55" transform="translate(1,1.5)" />
                <motion.path d={d} fill="none" stroke="url(#rf-noodle)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" style={{ pathLength: draw }} />
                <motion.path d={d} fill="none" stroke="#FCEFB8" strokeWidth="1.4" strokeLinecap="round" style={{ pathLength: draw }} transform="translate(-1,-1.5)" opacity="0.8" />
              </g>
            ))}
          </motion.g>
        </motion.g>

        {/* bowl front (cream) — covers strand bottoms so noodles emerge from the bowl */}
        <path d="M56,196 Q56,300 170,324 Q284,300 284,196 Q170,224 56,196 Z" fill="url(#rf-bowlc)" />
        <path d="M56,196 Q56,300 170,324 Q284,300 284,196" fill="none" stroke="#A89E86" strokeWidth="1.5" opacity="0.6" />
        {/* maroon band + key marks */}
        <path d="M64,236 Q170,262 276,236" fill="none" stroke="#9C2B2B" strokeWidth="15" />
        <g fill="#EFE9DB">
          {[88, 122, 156, 190, 224, 258].map((x, i) => (
            <rect key={i} x={x} y={i % 2 ? 233 : 235} width="9" height="9" rx="1.5" transform={`rotate(${(x - 170) * 0.12} ${x} 238)`} />
          ))}
        </g>
        {/* rim + side sheen */}
        <path d="M56,196 Q170,224 284,196" fill="none" stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="2" />
        <path d="M84,248 Q76,280 100,304" fill="none" stroke="#FFFFFF" strokeOpacity="0.2" strokeWidth="4" strokeLinecap="round" />

        {/* chopsticks + draped clump (in front, lift on scroll) */}
        <motion.g style={{ y: lift }}>
          <motion.g {...wobble}>
            {/* sticks: shadow edge, body, highlight */}
            <line x1="176" y1="184" x2="320" y2="64" stroke="#8A5A28" strokeWidth="9" strokeLinecap="round" transform="translate(1.5,2)" opacity="0.5" />
            <line x1="190" y1="178" x2="334" y2="58" stroke="#8A5A28" strokeWidth="9" strokeLinecap="round" transform="translate(1.5,2)" opacity="0.5" />
            <line x1="176" y1="184" x2="320" y2="64" stroke="url(#rf-stick)" strokeWidth="8" strokeLinecap="round" />
            <line x1="190" y1="178" x2="334" y2="58" stroke="url(#rf-stick)" strokeWidth="8" strokeLinecap="round" />
            <line x1="176" y1="184" x2="320" y2="64" stroke="#F0CB8E" strokeWidth="2" strokeLinecap="round" opacity="0.55" transform="translate(-1,-1.5)" />
            <line x1="190" y1="178" x2="334" y2="58" stroke="#F0CB8E" strokeWidth="2" strokeLinecap="round" opacity="0.55" transform="translate(-1,-1.5)" />
            {/* lacquered tips */}
            <line x1="176" y1="184" x2="194" y2="169" stroke="#6E4019" strokeWidth="8" strokeLinecap="round" />
            <line x1="190" y1="178" x2="208" y2="163" stroke="#6E4019" strokeWidth="8" strokeLinecap="round" />

            {/* noodles draped over the sticks */}
            {DRAPES.map((d, i) => (
              <g key={i}>
                <motion.path d={d} fill="none" stroke="#A8801F" strokeWidth="6" strokeLinecap="round" style={{ pathLength: draw }} opacity="0.5" transform="translate(1,1.5)" />
                <motion.path d={d} fill="none" stroke="url(#rf-noodle)" strokeWidth="5" strokeLinecap="round" style={{ pathLength: draw }} />
                <motion.path d={d} fill="none" stroke="#FCEFB8" strokeWidth="1.3" strokeLinecap="round" style={{ pathLength: draw }} transform="translate(-1,-1.5)" opacity="0.75" />
              </g>
            ))}
          </motion.g>
        </motion.g>
      </svg>
    </div>
  );
}
