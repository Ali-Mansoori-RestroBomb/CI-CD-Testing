import { useState, useEffect } from 'react';

/**
 * NotificationTicker
 *
 * A thin urgent strip rendered under the header that surfaces ONLY
 * high-severity unread notifications, auto-rotating through them every 5 s.
 * Clicking the strip opens the notification panel via `onOpen`.
 * A dismiss (×) button hides the ticker for the session without opening the panel.
 *
 * Props:
 *   items   {Array}    — notification items with shape
 *                        { _id, type, title, body, severity, status, createdAt, deepLink }
 *   onOpen  {Function} — called when the strip is clicked (not when × is clicked)
 *
 * Returns null when:
 *   • There are no high+unread items in `items`, OR
 *   • The user has dismissed the strip for this session.
 *
 * motion-reduce safe — no CSS animation is used; only setInterval-driven state.
 */
export default function NotificationTicker({ items = [], onOpen }) {
  // Derive the filtered list every render — only high+unread.
  const filtered = items.filter(
    (i) => i.status === 'unread' && i.severity === 'high'
  );
  const filteredLen = filtered.length;

  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  // Auto-rotate when there are multiple items to show.
  // The effect re-runs whenever filteredLen changes so the modulus stays valid.
  useEffect(() => {
    if (filteredLen <= 1) return undefined;

    const id = setInterval(() => {
      setIndex((prev) => (prev + 1) % filteredLen);
    }, 5000);

    return () => clearInterval(id);
  }, [filteredLen]);

  // Nothing to show.
  if (filteredLen === 0 || dismissed) return null;

  // Guard against a stale index after the list shrinks.
  const current = filtered[index % filteredLen];

  function handleDismiss(e) {
    e.stopPropagation(); // do NOT bubble to the strip's onClick → onOpen
    setDismissed(true);
  }

  return (
    <div
      role="alert"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen?.();
        }
      }}
      className={[
        'flex h-8 w-full cursor-pointer select-none items-center gap-2',
        'border-b border-amber-200 bg-amber-50 px-3',
        'text-xs text-amber-900',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400',
      ].join(' ')}
    >
      {/* Inline-SVG triangle-alert icon — no emoji */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-3.5 w-3.5 shrink-0 text-amber-600"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>

      {/* Current notification title */}
      <span className="truncate font-semibold">{current.title}</span>

      {/* Short body — visible on sm+ screens */}
      {current.body && (
        <span className="hidden sm:inline flex-1 truncate text-amber-700">
          {current.body}
        </span>
      )}

      {/* Dismiss button — stops propagation so onOpen is NOT called */}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={handleDismiss}
        className={[
          'ml-auto shrink-0 rounded p-0.5',
          'text-amber-600 hover:bg-amber-100 hover:text-amber-800',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400',
        ].join(' ')}
      >
        {/* Inline-SVG × icon — no emoji */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-3 w-3"
          aria-hidden="true"
          focusable="false"
        >
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}
