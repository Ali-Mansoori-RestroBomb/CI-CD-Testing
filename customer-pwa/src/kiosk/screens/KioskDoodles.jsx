/**
 * KioskDoodles — a soft, tiled food-doodle backdrop.
 *
 * Renders a full-cover, pointer-events-none SVG whose <pattern> scatters a few
 * hand-drawn line doodles (coffee cup, croissant, fork & knife, cupcake,
 * sparkle, donut, ice-cream) across the screen. Tinted with the brand accent
 * at low opacity so it adds warmth/personality without competing with content.
 * Drop it as the first child of a `relative` container; keep real content at a
 * higher z-index.
 */
export default function KioskDoodles({ className = '', opacity = 0.06 }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      <svg className="h-full w-full text-primary-700" style={{ opacity }} xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="kiosk-food-doodles" width="300" height="300" patternUnits="userSpaceOnUse">
            <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              {/* to-go coffee cup */}
              <g transform="translate(24,34) rotate(-10)">
                <path d="M2 10 h30 l-3 30 a3 3 0 0 1 -3 3 h-15 a3 3 0 0 1 -3 -3 z" />
                <path d="M-2 10 h38" />
                <path d="M6 2 h22 l2 8 h-26 z" />
                <path d="M12 -8 v-8 M18 -8 v-10 M24 -8 v-8" />
              </g>

              {/* croissant */}
              <g transform="translate(190,30) rotate(10)">
                <path d="M2 26 c4 -16 20 -24 40 -20 c-7 3 -10 9 -10 15 c7 -3 14 -1 18 4 c-14 6 -34 8 -48 1 z" />
                <path d="M14 18 l4 8 M26 14 l3 9 M36 16 l2 7" />
              </g>

              {/* fork & knife */}
              <g transform="translate(120,120) rotate(-6)">
                <path d="M4 2 v14 a4 4 0 0 0 4 4 v24 M8 2 v14 M12 2 v14 a4 4 0 0 1 -4 4" />
                <path d="M26 2 c-4 0 -6 5 -6 11 s2 8 6 8 v23" />
              </g>

              {/* sparkle */}
              <g transform="translate(255,140)">
                <path d="M8 0 l2 10 l10 2 l-10 2 l-2 10 l-2 -10 l-10 -2 l10 -2 z" />
              </g>

              {/* cupcake */}
              <g transform="translate(36,170) rotate(6)">
                <path d="M6 18 h28 l-3 22 h-22 z" />
                <path d="M6 18 a14 9 0 0 1 28 0" />
                <path d="M20 6 v4" />
                <circle cx="20" cy="4" r="2.4" />
              </g>

              {/* donut */}
              <g transform="translate(210,196)">
                <circle cx="18" cy="18" r="16" />
                <circle cx="18" cy="18" r="6" />
                <path d="M10 8 l3 3 M26 10 l-3 3 M28 22 l-3 -1 M10 26 l3 -2" />
              </g>

              {/* ice-cream cone */}
              <g transform="translate(120,230) rotate(-8)">
                <path d="M6 16 h22 l-11 28 z" />
                <path d="M6 16 a11 9 0 0 1 22 0" />
                <path d="M12 8 a6 6 0 0 1 10 0" />
              </g>

              {/* small sparkle */}
              <g transform="translate(48,272)">
                <path d="M6 0 l1.6 7 l7 1.6 l-7 1.6 l-1.6 7 l-1.6 -7 l-7 -1.6 l7 -1.6 z" />
              </g>
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#kiosk-food-doodles)" />
      </svg>
    </div>
  );
}
