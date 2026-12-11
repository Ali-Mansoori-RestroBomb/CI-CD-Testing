import { useState } from 'react';
import { useNotifications } from '../../hooks/useNotifications.js';
import NotificationPanel from './NotificationPanel.jsx';
import { BELL_MARKER } from './markers.js';

/**
 * NotificationBell
 *
 * Renders a header bell button with an unread-count badge.
 * Clicking toggles the NotificationPanel dropdown.
 *
 * Props (standalone mode):
 *   restaurantId {string} — passed to useNotifications; the hook is called internally.
 *
 * Props (controlled/layout mode — single hook instance):
 *   When the caller already owns a useNotifications instance (e.g. OwnerLayout),
 *   pass the hook slice as props and the internal hook becomes a no-op:
 *   items, unreadCount, settings, markRead, markAllRead, muted, setMuted
 *
 *   To let a parent open the panel (e.g. from NotificationTicker), also pass:
 *   open {boolean}, onOpenChange {(bool) => void}
 *
 *   spotMapOrdering {boolean} — when true, bill/waiter notifications route to
 *                               /qsr-pos?highlight=N; passed from OwnerLayout
 *                               via restaurant.flags.spotMapOrdering.
 */
export default function NotificationBell({
  restaurantId,
  // Optional hook-slice overrides (parent owns the single hook instance)
  items: pItems,
  unreadCount: pUnreadCount,
  settings: pSettings,
  markRead: pMarkRead,
  markAllRead: pMarkAllRead,
  muted: pMuted,
  setMuted: pSetMuted,
  error: pError,
  // Optional controlled open state (lets ticker/parent open the panel)
  open: pOpen,
  onOpenChange: pOnOpenChange,
  // Flag-gated routing
  spotMapOrdering = false,
}) {
  const controlled = pItems !== undefined;

  // Always call the hook (rules of hooks). When controlled from outside,
  // pass null so all effects return early — no duplicate socket/timer setup.
  const hook = useNotifications(controlled ? null : restaurantId);

  const items       = controlled ? pItems       : hook.items;
  const unreadCount = controlled ? pUnreadCount : hook.unreadCount;
  const settings    = controlled ? pSettings    : hook.settings;
  const markRead    = controlled ? pMarkRead    : hook.markRead;
  const markAllRead = controlled ? pMarkAllRead : hook.markAllRead;
  const muted       = controlled ? pMuted       : hook.muted;
  const setMuted    = controlled ? pSetMuted    : hook.setMuted;
  const error       = controlled ? pError       : hook.error;

  const [openLocal, setOpenLocal] = useState(false);
  const open    = pOpen !== undefined ? pOpen    : openLocal;
  const setOpen = pOpen !== undefined ? pOnOpenChange : setOpenLocal;

  // Cap the displayed count at 99+.
  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);
  const showBadge  = unreadCount > 0;

  return (
    <div className="relative inline-flex">
      {/* Bell button */}
      <button
        type="button"
        {...{ [BELL_MARKER]: '' }}
        aria-label={muted ? 'Notifications (muted)' : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((prev) => !prev)}
        className="relative cursor-pointer rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 transition-colors"
      >
        {/* Inline SVG bell — no emoji. Struck through while muted so the mute
            toggle inside the panel is visible from the header (#102). */}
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
          {muted ? (
            <>
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              <path d="M18.63 13A17.9 17.9 0 0 1 18 8" />
              <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
              <path d="M18 8a6 6 0 0 0-9.33-5" />
              <line x1="2" x2="22" y1="2" y2="22" />
            </>
          ) : (
            <>
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </>
          )}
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
          error={error}
          onClose={() => setOpen(false)}
          spotMapOrdering={spotMapOrdering}
        />
      )}
    </div>
  );
}
