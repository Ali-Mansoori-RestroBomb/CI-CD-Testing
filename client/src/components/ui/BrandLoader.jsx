import { MARK_VIEWBOX, MARK_PATHS, LOGO_BRAND, LOGO_CREAM, LOGO_INK } from './brandLogoPaths.js';

/**
 * The RestroBomb mark, drawing itself on a loop. Our loader.
 *
 * Same trick as the login screen: the logo is real geometry, so `pathLength="1"`
 * normalises each contour and the dash offset can run 1 → 0 → -1, which draws
 * the stroke on and then off again in one continuous pass. The two glyphs are
 * a beat apart, so it never looks like a single mechanical sweep.
 *
 * A faint fill sits underneath at all times. A loader that is invisible for
 * part of its own cycle reads as a broken page, and a resting state must never
 * depend on an animation running — the login screen taught that one the hard
 * way.
 *
 * @param {number} size   px, square
 * @param {'ink'|'cream'} tone  'cream' on dark surfaces
 * @param {string} label  announced to screen readers; '' to stay silent when
 *                        a nearby element already says the page is loading
 */
export default function BrandLoader({
  size = 40,
  tone = 'ink',
  label = 'Loading',
  className = '',
  ...rest
}) {
  const neutral = tone === 'cream' ? LOGO_CREAM : LOGO_INK;
  const colour = (p) => (p.tone === 'cream' ? neutral : LOGO_BRAND);

  return (
    <span
      role="status"
      className={`inline-flex items-center justify-center ${className}`}
      {...rest}
    >
      <svg viewBox={MARK_VIEWBOX} width={size} height={size} aria-hidden="true" focusable="false">
        {/* The shape, always there. Dim under the trace, and brought up to
            full strength for anyone who has asked for less motion — for them
            this is the whole indicator, so it has to be legible on its own. */}
        <g opacity="0.14" className="motion-reduce:opacity-100 motion-reduce:animate-pulse">
          {MARK_PATHS.map((p, i) => (
            <path key={i} d={p.d} fill={colour(p)} />
          ))}
        </g>

        {/* The travelling stroke. */}
        <g className="motion-reduce:hidden">
          {MARK_PATHS.map((p, i) => (
            <path
              key={i}
              d={p.d}
              fill="none"
              pathLength="1"
              strokeDasharray="1"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
              stroke={colour(p)}
              className="motion-safe:animate-mark-trace"
              style={{ animationDelay: `${i * 140}ms` }}
            />
          ))}
        </g>
      </svg>
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}

/**
 * The loader centred in a block of its own — the shape almost every route
 * fallback in the app was hand-rolling as a bare orange ring.
 *
 * @param {boolean} full  fill the viewport rather than a section of it
 */
export function PageLoader({ full = false, tone = 'ink', label = 'Loading' }) {
  return (
    <div className={`flex items-center justify-center ${full ? 'min-h-screen' : 'h-64'}`}>
      <BrandLoader size={full ? 64 : 48} tone={tone} label={label} />
    </div>
  );
}
