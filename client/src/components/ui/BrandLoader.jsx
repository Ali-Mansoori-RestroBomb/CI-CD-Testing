import { MARK_VIEWBOX, MARK_PATHS, LOGO_BRAND, LOGO_CREAM, LOGO_INK } from './brandLogoPaths.js';

/**
 * The RestroBomb mark drawing itself, then landing as the solid logo.
 *
 * One contour traces from its start point all the way back to it, the second
 * follows, and only once both have closed does the filled mark arrive and the
 * outlines dissolve into it. Then it starts over.
 *
 * `pathLength="1"` is what makes this possible: it normalises every contour to
 * the same length, so the dash offset can run 1 → 0 as a plain percentage and
 * both glyphs trace at a rate we control rather than one set by how long their
 * outlines happen to be.
 *
 * The fill never drops below 0.12. A loader that is fully invisible for part of
 * its own cycle reads as a broken page, and a state you can land on must never
 * depend on an animation running.
 */
const STROKE_ANIMATION = ['motion-safe:animate-mark-stroke-a', 'motion-safe:animate-mark-stroke-b'];

/**
 * @param {number} size   px, square
 * @param {'ink'|'cream'} tone  'cream' on dark surfaces
 * @param {string} label  announced to screen readers; '' to stay silent when
 *                        something beside it already says the page is loading
 */
export default function BrandLoader({
  size = 96,
  tone = 'ink',
  label = 'Loading',
  className = '',
  ...rest
}) {
  const neutral = tone === 'cream' ? LOGO_CREAM : LOGO_INK;
  const colour = (p) => (p.tone === 'cream' ? neutral : LOGO_BRAND);

  return (
    <span role="status" className={`inline-flex items-center justify-center ${className}`} {...rest}>
      <svg viewBox={MARK_VIEWBOX} width={size} height={size} aria-hidden="true" focusable="false">
        {/* The solid mark. Faint until the strokes close, then it lands.
            Reduced motion skips all of that and simply pulses the logo — for
            those users this is the entire indicator, so it has to read on
            its own. */}
        <g
          className="opacity-[0.12] motion-safe:animate-mark-form motion-reduce:animate-pulse motion-reduce:opacity-100"
        >
          {MARK_PATHS.map((p, i) => (
            <path key={i} d={p.d} fill={colour(p)} />
          ))}
        </g>

        {/* The travelling outlines. */}
        <g className="motion-reduce:hidden">
          {MARK_PATHS.map((p, i) => (
            <path
              key={i}
              d={p.d}
              fill="none"
              pathLength="1"
              strokeDasharray="1"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
              stroke={colour(p)}
              className={STROKE_ANIMATION[i] ?? STROKE_ANIMATION[STROKE_ANIMATION.length - 1]}
            />
          ))}
        </g>
      </svg>
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}

/**
 * The loader centred in the space it has — the shape almost every route
 * fallback in the app was hand-rolling as a bare orange ring.
 *
 * Sections use most of the viewport height rather than a fixed strip, so the
 * mark lands near the middle of the screen instead of hugging the top of the
 * content area.
 *
 * @param {boolean} full  own the whole viewport rather than a content area
 */
export function PageLoader({ full = false, tone = 'ink', label = 'Loading' }) {
  return (
    <div className={`flex items-center justify-center ${full ? 'min-h-screen' : 'min-h-[60vh]'}`}>
      <BrandLoader size={full ? 132 : 108} tone={tone} label={label} />
    </div>
  );
}
