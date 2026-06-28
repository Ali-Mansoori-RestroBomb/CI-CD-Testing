import { useState } from 'react';
import { useNotifications } from '../../hooks/useNotifications.js';
import NotificationPanel from './NotificationPanel.jsx';

/**
 * NotificationBell
 *
 * Renders a header bell button with an unread-count badge.
 * Clicking toggles the NotificationPanel dropdown.
 *
 * Props:
 *   restaurantId {string} — passed to useNotifications
 */
export default function NotificationBell({ restaurantId }) {
  const { items, unreadCount, settings, markRead, markAllRead, muted, setMuted } =
    useNotifications(restaurantId);

  const [open, setOpen] = useState(false);

  // Cap the displayed count at 99+.
  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);
  const showBadge  = unreadCount > 0;

  return (
    <div className="relative inline-flex">
      {/* Bell button */}
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((prev) => !prev)}
        className="relative cursor-pointer rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 transition-colors"
      >
        {/* Inline SVG bell — no emoji */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-5 w-5"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>

        {/* Unread-count badge */}
        {showBadge && (
          <span
            className="absolute -top-1 -right-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-red-500 px-0.5 text-[10px] font-semibold leading-none text-white tabular-nums"
            aria-label={`${unreadCount} unread notifications`}
          >
            {badgeLabel}
          </span>
        )}
      </button>

      {/* Panel dropdown — rendered when open */}
      {open && (
        <NotificationPanel
          items={items}
          settings={settings}
          markRead={markRead}
          markAllRead={markAllRead}
          muted={muted}
          setMuted={setMuted}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
