import { useId } from 'react';

/**
 * RestroBomb brand mark (flat SVG recreation of the logo: crossed fork + spoon,
 * lit bomb, spark) with an optional wordmark. Works on light and dark surfaces.
 *
 * @param {number}  size              mark height in px (default 32)
 * @param {boolean} showWordmark      render the "RestroBomb" wordmark beside the mark
 * @param {string}  className         wrapper classes
 * @param {string}  wordmarkClassName color/size classes for the "Restro" part (Bomb is always brand orange)
 */
export default function BrandLogo({ size = 32, showWordmark = false, className = '', wordmarkClassName = 'text-gray-900' }) {
  const uid = useId().replace(/:/g, '');
  const bomb = `rb-bomb-${uid}`;
  const steel = `rb-steel-${uid}`;
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <svg width={size} height={size} viewBox="0 0 96 96" fill="none" role="img" aria-label="RestroBomb" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id={bomb} cx="38%" cy="30%" r="78%">
            <stop offset="0%" stopColor="#fdba74" />
            <stop offset="42%" stopColor="#f97316" />
            <stop offset="100%" stopColor="#c2410c" />
          </radialGradient>
          <linearGradient id={steel} x1="0" y1="0" x2="1" y2="1.2">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="50%" stopColor="#cbd5e1" />
            <stop offset="100%" stopColor="#8593a5" />
          </linearGradient>
        </defs>
        {/* crossed cutlery behind the bomb */}
        <g fill={`url(#${steel})`} stroke="#6b7889" strokeWidth="1.1" strokeLinejoin="round" strokeLinecap="round">
          <g transform="translate(46,50) rotate(-41)">
            <rect x="-3.2" y="-4" width="6.4" height="42" rx="3.2" />
            <path d="M-9,-6 q9,6 18,0 v-9 q-9,4 -18,0 z" />
            <path d="M-9,-15 v-19 M-3,-15 v-21 M3,-15 v-21 M9,-15 v-19" stroke={`url(#${steel})`} strokeWidth="3.4" />
            <path d="M-9,-15 v-19 M-3,-15 v-21 M3,-15 v-21 M9,-15 v-19" stroke="#6b7889" strokeWidth="0.7" fill="none" />
          </g>
          <g transform="translate(50,50) rotate(41)">
            <rect x="-3.2" y="-4" width="6.4" height="42" rx="3.2" />
            <ellipse cx="0" cy="-27" rx="9.5" ry="13.5" />
          </g>
        </g>
        {/* bomb body + gloss */}
        <circle cx="48" cy="55" r="22.5" fill={`url(#${bomb})`} stroke="#1e293b" strokeWidth="2.6" />
        <path d="M34,49 a18,18 0 0 1 12,-12" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity="0.72" />
        {/* fuse cap + cord + spark */}
        <rect x="59" y="31" width="10" height="8" rx="2" transform="rotate(40 64 35)" fill="#334155" stroke="#1e293b" strokeWidth="1.4" />
        <path d="M66,32 q9,-4 11,-15" stroke="#475569" strokeWidth="3" strokeLinecap="round" />
        <path d="M77,6 l2.7,7.3 7.3,2.7 -7.3,2.7 -2.7,7.3 -2.7,-7.3 -7.3,-2.7 7.3,-2.7 z" fill="#f59e0b" />
      </svg>
      {showWordmark && (
        <span className={`font-extrabold tracking-tight leading-none ${wordmarkClassName}`} style={{ fontSize: Math.round(size * 0.62) }}>
          Restro<span className="text-primary-600">Bomb</span>
        </span>
      )}
    </span>
  );
}
