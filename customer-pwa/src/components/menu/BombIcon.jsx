import { useId } from 'react';

/**
 * RestroBomb logo bomb: orange sphere, fuse, spark.
 * Optional animated spark via CSS class.
 * variant "light" = white/cream for use on orange FAB.
 */
export default function BombIcon({ className = '', animated = false, variant = 'default', ...props }) {
  const id = useId().replace(/:/g, '');
  const isLight = variant === 'light';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 56"
      fill="none"
      className={className}
      aria-hidden
      {...props}
    >
      {/* Spark at top of fuse – animated via .bomb-spark-glow when animated=true */}
      <g className={animated ? 'bomb-spark-glow' : ''}>
        <path
          d="M24 4l1.5 4.5L30 10l-4.5 1.5L24 16l-1.5-4.5L18 10l4.5-1.5L24 4z"
          fill={isLight ? '#fef3c7' : '#fbbf24'}
          stroke={isLight ? '#f59e0b' : '#f59e0b'}
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
      </g>
      {/* Fuse: short segmented path */}
      <path
        d="M24 10v6m0 0c-1.5 0-2.5.8-2.5 2s1 2 2.5 2 2.5-.8 2.5-2-1-2-2.5-2z"
        stroke={isLight ? '#92400e' : '#b45309'}
        strokeWidth="1.8"
        strokeLinecap="round"
        fill="none"
      />
      {/* Sphere */}
      <defs>
        <linearGradient id={`bomb-sphere-${id}`} x1="0%" y1="0%" x2="100%" y2="100%">
          {isLight ? (
            <>
              <stop offset="0%" stopColor="#fff" />
              <stop offset="50%" stopColor="#fffbeb" />
              <stop offset="100%" stopColor="#fef3c7" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#f97316" />
              <stop offset="50%" stopColor="#ea580c" />
              <stop offset="100%" stopColor="#c2410c" />
            </>
          )}
        </linearGradient>
        <filter id={`bomb-shadow-${id}`} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="2" stdDeviation="1.5" floodOpacity={isLight ? 0.2 : 0.25} />
        </filter>
      </defs>
      <circle
        cx="24"
        cy="38"
        r="18"
        fill={`url(#bomb-sphere-${id})`}
        stroke={isLight ? '#d97706' : '#9a3412'}
        strokeWidth="1.2"
        filter={`url(#bomb-shadow-${id})`}
      />
      {/* Small highlight/depression on front */}
      <ellipse cx="20" cy="34" rx="4" ry="3" fill="#000000" fillOpacity={isLight ? 0.08 : 0.15} />
    </svg>
  );
}
