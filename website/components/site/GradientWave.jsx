/**
 * Silky flowing gradient ribbon — the hero signature (Handhold-style).
 * A twisting silk band whose thickness pinches and swells (top + bottom edges
 * run at different phases), filled with a blue→gold gradient, softly blurred and
 * drifting. Transparent background, ends feather off-canvas. CSS-only motion,
 * pauses under prefers-reduced-motion.
 */
export default function GradientWave({ className = '' }) {
  return (
    <div aria-hidden className={`pointer-events-none overflow-visible ${className}`}>
      <svg
        className="ribbon-drift h-full w-full overflow-visible"
        viewBox="0 0 1440 360"
        preserveAspectRatio="xMidYMid meet"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="rb-main" x1="0" y1="0" x2="1" y2="0.25">
            <stop offset="0%" stopColor="#4a6bff" />
            <stop offset="30%" stopColor="#7c7cf2" />
            <stop offset="55%" stopColor="#c79fd6" />
            <stop offset="75%" stopColor="#f0a92c" />
            <stop offset="100%" stopColor="#ffd98a" />
          </linearGradient>
          <linearGradient id="rb-hi" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.0" />
            <stop offset="35%" stopColor="#ffffff" stopOpacity="0.55" />
            <stop offset="60%" stopColor="#fff2d6" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.0" />
          </linearGradient>
          <filter id="rb-soft" x="-30%" y="-80%" width="160%" height="260%">
            <feGaussianBlur stdDeviation="10" />
          </filter>
          <filter id="rb-softer" x="-30%" y="-120%" width="160%" height="340%">
            <feGaussianBlur stdDeviation="34" />
          </filter>
        </defs>

        {/* ambient glow underneath the ribbon */}
        <path
          d="M-160,210 C 240,90 520,300 820,190 C 1080,95 1320,250 1620,150"
          fill="none"
          stroke="url(#rb-main)"
          strokeWidth="150"
          strokeLinecap="round"
          filter="url(#rb-softer)"
          opacity="0.45"
        />

        {/* the silk ribbon: a filled strip between two out-of-phase edges so it
            visually twists (pinches where the edges converge) */}
        <path
          d="
            M-160,196
            C 240,84 520,286 820,182
            C 1080,92 1320,238 1620,140
            L 1620,196
            C 1320,300 1080,150 820,246
            C 520,344 240,150 -160,262
            Z"
          fill="url(#rb-main)"
          filter="url(#rb-soft)"
          opacity="0.9"
        />

        {/* bright highlight thread riding along the top edge */}
        <path
          d="M-160,190 C 240,78 520,280 820,176 C 1080,86 1320,232 1620,134"
          fill="none"
          stroke="url(#rb-hi)"
          strokeWidth="10"
          strokeLinecap="round"
          filter="url(#rb-soft)"
          opacity="0.9"
        />
      </svg>
    </div>
  );
}
