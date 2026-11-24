import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PANEL_MARKER, BELL_MARKER } from './markers.js';

/**
 * Formats a date string or Date object as a human-readable relative time.
 * Returns: "just now", "2 min ago", "3 h ago", "4 d ago"
 * @param {string|Date} date
 * @returns {string}
 */
function timeAgo(date) {
  const diffMs = Date.now() - new Date(date).getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH} h ago`;
  const diffD = Math.floor(diffH / 24);
  return `${diffD} d ago`;
}

/**
 * Returns Tailwind classes for the severity dot indicator.
 * high → red, warning → amber, info/default → slate
 */
function severityDotClass(severity) {
  if (severity === 'high') return 'bg-red-500';
  if (severity === 'warning') return 'bg-amber-400';
  return 'bg-slate-400';
}

/**
 * Resolves where clicking a notification should navigate.
 *
 * bill_asked / waiter_call are checked first (before the stored deepLink) so
 * the spotMapOrdering flag governs the route even for older notifications
 * whose stored deepLink might still say '/table-map'.
 *
 * For all other types: prefers stored deepLink, then refType/refId, then the
 * notification type — so notifications created before deepLinks existed still
 * route correctly.
 *
 * @param {object} item
 * @param {{ spotMapOrdering?: boolean }} opts
 * @returns {string|null} a router path, or null when nothing sensible to open.
 */
export function routeForNotification(item, { spotMapOrdering = false } = {}) {
  if (!item) return null;
  // Flag-aware routing — runs before the deepLink check so the spotMapOrdering
  // flag governs even when a notification's stored deepLink says '/table-map'
  // or '/orders?focus='. Spot-map cafes operate from the Fast POS spot map, so
  // bill/waiter AND spot orders open it (highlighting the spot when known).
  const isBillWaiter = item.type === 'bill_asked' || item.type === 'waiter_call';
  const isOrder = item.type === 'pwa_order' || item.type === 'order_punched';
  if (spotMapOrdering && (isBillWaiter || isOrder)) {
    const tn = item.meta?.tableNumber;
    if (tn != null) return `/qsr-pos?highlight=${encodeURIComponent(tn)}`;
    // No spot: bill/waiter still belong on the spot map; a spot-less order
    // (e.g. a delivery order) falls through to the orders list below.
    if (isBillWaiter) return '/qsr-pos';
  }
  if (isBillWaiter) return '/table-map';
  if (item.deepLink) return item.deepLink;
  switch (item.refType) {
    case 'order':
      return item.refId ? `/orders?focus=${item.refId}` : '/orders';
    case 'session':
    case 'table':
      return '/table-map';
    case 'ingredient':
      // Restock lists both below-par/out AND expiring-soon items.
      return '/inventory/restock';
    default:
      break;
  }
  switch (item.type) {
    case 'low_stock':
    case 'expiring_stock':
      return '/inventory/restock';
    case 'pwa_order':
    case 'order_punched':
      return item.refId ? `/orders?focus=${item.refId}` : '/orders';
    default:
      return null;
  }
}

/**
 * NotificationPanel
 *
 * Dropdown notification feed. Rendered by NotificationBell when open.
 *
 * Props:
 *   items            {Array}    — notification objects from useNotifications
 *   markRead         {Function} — (id) => void
 *   markAllRead      {Function} — () => void
 *   muted            {boolean}  — current mute state
 *   setMuted         {Function} — (bool) => void
 *   error            {string}   — set when markAllRead failed (BUG-009), e.g. a
 *                                 restricted staff member without Settings access
 *   onClose          {Function} — called to close the panel
 *   spotMapOrdering  {boolean}  — when true, bill/waiter notifications route to
 *                                 /qsr-pos?highlight=N instead of /table-map
 */
export default function NotificationPanel({
  items = [],
  markRead,
  markAllRead,
  muted,
  setMuted,
  error,
  onClose,
  spotMapOrdering = false,
}) {
  const navigate = useNavigate();
  const panelRef = useRef(null);
  // The panel hangs off the bell's right edge by default. Where the bell sits
  // near the LEFT of the window — the sidebar header (stores without the Ask
  // bar, and every cashier) and the collapsed rail — a 20rem panel anchored
  // that way runs off the left of the screen. Measure once on open and hang it
  // off the left edge instead when it would. Skipped under jsdom, which
  // reports every rect as zero-width.
  const [alignLeft, setAlignLeft] = useState(false);
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.left < 8) setAlignLeft(true);
  }, []);

  // Click-outside handler — closes the panel when clicking outside it.
  //
  // #102: the bell is mounted in MORE THAN ONE layout slot at once (OwnerLayout
  // puts the same element in the desktop header/sidebar and in the mobile app
  // bar; all but one are CSS-hidden — `md:hidden` / `hidden md:flex` — but every
  // one of them is still in the DOM). They share a single controlled `open`, so
  // opening the panel mounts several panels, each installing this listener.
  //
  // Testing only our own `panelRef` made a click inside the VISIBLE panel count
  // as "outside" for the hidden one, which called onClose on `mousedown` — the
  // button unmounted mid-gesture and its `click` never fired. That is why
  // "Mark all read" and the mute toggle did nothing and the unread count never
  // cleared. So: a click inside ANY panel, or on ANY bell button, is not outside.
  // The bell's own button is excluded so `click` can toggle the panel shut
  // instead of mousedown closing it and the toggle immediately reopening it.
  useEffect(() => {
    function handleMouseDown(e) {
      const target = e.target;
      if (target instanceof Element && target.closest(`[${PANEL_MARKER}], [${BELL_MARKER}]`)) return;
      if (panelRef.current && !panelRef.current.contains(target)) {
        onClose();
      }
    }
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [onClose]);

  function handleItemClick(item) {
    markRead(item._id);
    const route = routeForNotification(item, { spotMapOrdering });
    if (route) {
      navigate(route);
      onClose();
    }
  }

  return (
    <div
      ref={panelRef}
      {...{ [PANEL_MARKER]: '' }}
      role="dialog"
      aria-label="Notifications"
      className={`absolute top-full z-50 mt-2 w-80 max-w-[calc(100vw-1rem)] rounded-lg border border-gray-200 bg-white shadow-lg ring-1 ring-black/5 ${
        alignLeft ? 'left-0' : 'right-0'
      }`}
    >
      {/* Header row */}
      <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
        <span className="flex-1 text-sm font-semibold text-gray-800">Notifications</span>

        {/* Mute toggle */}
        <button
          type="button"
          aria-label={muted ? 'Unmute notifications' : 'Mute notifications'}
          onClick={() => setMuted(!muted)}
          className="cursor-pointer rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60 transition-colors"
        >
          {muted ? (
            /* Bell-off SVG */
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              <path d="M18.63 13A17.9 17.9 0 0 1 18 8" />
              <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
              <path d="M18 8a6 6 0 0 0-9.33-5" />
              <line x1="2" x2="22" y1="2" y2="22" />
            </svg>
          ) : (
            /* Bell SVG */
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          )}
        </button>

        {/* Mark all read */}
        <button
          type="button"
          aria-label="Mark all read"
          onClick={markAllRead}
          className="cursor-pointer rounded px-2 py-1 text-xs font-medium text-orange-600 hover:bg-orange-50 hover:text-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60 transition-colors"
        >
          Mark all read
        </button>
      </div>

      {/* BUG-009: markAllRead used to fail silently — this is the only place
          that error reaches the person clicking the button. */}
      {error && (
        <p role="alert" className="border-b border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {/* Notification list */}
      <ul className="max-h-80 overflow-y-auto divide-y divide-gray-100" role="list">
        {items.length === 0 ? (
          <li className="flex items-center justify-center py-10 text-sm text-slate-400">
            No notifications
          </li>
        ) : (
          items.map((item) => (
            <li
              key={item._id}
              role="listitem"
              className={`flex cursor-pointer gap-3 px-4 py-3 transition-colors hover:bg-gray-50 ${
                item.status === 'unread' ? 'bg-blue-50' : ''
              }`}
              onClick={() => handleItemClick(item)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleItemClick(item);
                }
              }}
            >
              {/* Severity dot */}
              <span
                className={`mt-1.5 h-2 w-2 flex-shrink-0 rounded-full ${severityDotClass(
                  item.severity
                )}`}
                aria-hidden="true"
              />

              {/* Content */}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-800 leading-snug">{item.title}</p>
                {item.body && (
                  <p className="mt-0.5 text-xs text-gray-500 leading-snug">{item.body}</p>
                )}
                <p className="mt-1 text-xs tabular-nums text-slate-400">
                  {timeAgo(item.createdAt)}
                </p>
              </div>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
