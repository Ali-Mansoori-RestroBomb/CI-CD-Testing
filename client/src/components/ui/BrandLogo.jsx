import {
  MARK_VIEWBOX, MARK_PATHS,
  LOCKUP_VIEWBOX, LOCKUP_PATHS,
  LOGO_BRAND, LOGO_CREAM, LOGO_INK,
} from './brandLogoPaths.js';

const VIEWBOX = { mark: MARK_VIEWBOX, lockup: LOCKUP_VIEWBOX };
const PATHS = { mark: MARK_PATHS, lockup: LOCKUP_PATHS };

/** Aspect ratio per variant, so `size` can mean height and width follows. */
const ASPECT = { mark: 136 / 116, lockup: 512 / 248 };

/**
 * The RestroBomb logo.
 *
 * @param {number}  size      rendered HEIGHT in px (width follows the artwork)
 * @param {boolean} showWordmark  render the full lockup rather than the bare mark
 * @param {'ink'|'cream'} tone    'ink' for light backgrounds, 'cream' for dark
 * @param {string}  className
 *
 * The wordmark is real vector geometry now, not text beside an icon, so it
 * cannot drift out of alignment with the mark at any size.
 */
export default function BrandLogo({
  size = 32,
  showWordmark = false,
  tone = 'ink',
  className = '',
  ...rest
}) {
  const variant = showWordmark ? 'lockup' : 'mark';
  const creamAs = tone === 'cream' ? LOGO_CREAM : LOGO_INK;

  return (
    <svg
      viewBox={VIEWBOX[variant]}
      height={size}
      width={Math.round(size * ASPECT[variant])}
      role="img"
      aria-label="RestroBomb"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...rest}
    >
      {PATHS[variant].map((p, i) => (
        <path key={i} d={p.d} fill={p.tone === 'cream' ? creamAs : LOGO_BRAND} />
      ))}
    </svg>
  );
}
