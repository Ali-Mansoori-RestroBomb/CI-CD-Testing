// Fixed at top-centre so the same component works whether the page scrolls or an
// inner container does — no positioning branch between the two.
//
// orange-600 is #ea580c, the brand colour already in both web manifests, and it is a
// stock Tailwind token — so this file copies into all three apps unchanged.

export default function PullIndicator({ state, distance }) {
  if (state === 'idle') return null;

  const spinning = state === 'refreshing';
  const armed = state === 'armed';

  return (
    <div
      data-state={state}
      role={spinning ? 'status' : undefined}
      aria-label={spinning ? 'Refreshing' : undefined}
      className="pointer-events-none fixed left-1/2 top-0 z-50"
      // The inline transform is the single source of truth for BOTH axes: it has to
      // carry the finger travel, and it already re-states the -50% centring. A
      // `-translate-x-1/2` class alongside it is dead — overridden every render — and
      // a later edit that trusted it would pin the indicator to the left edge.
      style={{ transform: `translate(-50%, ${Math.round(distance)}px)` }}
    >
      <div className="mt-2 flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-md ring-1 ring-gray-200">
        <svg
          xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
          aria-hidden="true"
          className={`text-orange-600 motion-safe:transition-transform ${spinning ? 'motion-safe:animate-spin' : ''}`}
          style={!spinning && armed ? { transform: 'rotate(180deg)' } : undefined}
        >
          <path d="M12 5v14" />
          <path d="m19 12-7 7-7-7" />
        </svg>
      </div>
    </div>
  );
}
