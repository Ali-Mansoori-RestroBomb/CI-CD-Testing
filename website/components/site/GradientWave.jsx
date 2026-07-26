/**
 * Silky flowing gradient ribbon — the hero signature (Handhold-style).
 * Pure inline SVG: layered blurred wavy bands (blue → gold), a soft grain
 * overlay, drifting slowly. Server component; motion is CSS-only and pauses
 * under prefers-reduced-motion.
 */
export default function GradientWave({ className = '' }) {
  return (
    <div aria-hidden className={`pointer-events-none overflow-hidden ${className}`}>
      <svg
        className="ribbon-drift h-full w-full"
        viewBox="0 0 1440 520"
        preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="rb-a" x1="0" y1="0" x2="1" y2="0.4">
            <stop offset="0%" stopColor="#3b5bfd" />
            <stop offset="42%" stopColor="#8b7bf0" />
            <stop offset="70%" stopColor="#f0a92c" />
            <stop offset="100%" stopColor="#fbdca0" />
          </linearGradient>
          <linearGradient id="rb-b" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#f0a92c" />
            <stop offset="45%" stopColor="#fbdca0" />
            <stop offset="78%" stopColor="#6f86ff" />
            <stop offset="100%" stopColor="#3b5bfd" />
          </linearGradient>
          <filter id="rb-blur" x="-20%" y="-40%" width="140%" height="180%">
            <feGaussianBlur stdDeviation="26" />
          </filter>
          <filter id="rb-blur2" x="-20%" y="-40%" width="140%" height="180%">
            <feGaussianBlur stdDeviation="14" />
          </filter>
          <filter id="rb-grain">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer><feFuncA type="linear" slope="0.06" /></feComponentTransfer>
            <feComposite operator="in" in2="SourceGraphic" />
          </filter>
        </defs>

        {/* soft wide band */}
        <path
          d="M-120,300 C 220,140 460,420 760,300 C 1040,190 1240,400 1560,250 L 1560,560 L -120,560 Z"
          fill="url(#rb-a)"
          filter="url(#rb-blur)"
          opacity="0.55"
        />
        {/* crisper ribbon */}
        <path
          d="M-120,330 C 260,210 480,430 780,320 C 1060,220 1260,410 1560,290"
          fill="none"
          stroke="url(#rb-b)"
          strokeWidth="120"
          strokeLinecap="round"
          filter="url(#rb-blur2)"
          opacity="0.8"
        />
        {/* highlight thread */}
        <path
          d="M-120,340 C 260,230 480,440 780,330 C 1060,235 1260,420 1560,300"
          fill="none"
          stroke="url(#rb-a)"
          strokeWidth="42"
          strokeLinecap="round"
          filter="url(#rb-blur2)"
          opacity="0.9"
        />
        {/* grain */}
        <rect x="0" y="0" width="1440" height="520" filter="url(#rb-grain)" opacity="0.5" />
      </svg>
    </div>
  );
}
