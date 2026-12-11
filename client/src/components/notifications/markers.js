/**
 * Marker attributes shared by NotificationBell and NotificationPanel.
 *
 * The bell is mounted in MORE THAN ONE layout slot at once — OwnerLayout puts
 * the same element in the desktop header/sidebar and in the mobile app bar, and
 * all but one are only CSS-hidden, so every one of them is still in the DOM.
 * They share a single controlled `open`, so opening the panel mounts several
 * panels at once.
 *
 * That makes "was this click outside the panel?" a question about EVERY panel
 * and EVERY bell on the page, not just one instance's own DOM node. These
 * attributes are how the click-outside handler asks it. See the handler in
 * NotificationPanel.jsx — #102.
 *
 * They live in their own module so that a test mocking NotificationPanel does
 * not take the bell's marker away with it.
 */
export const PANEL_MARKER = 'data-rb-notification-panel';
export const BELL_MARKER = 'data-rb-notification-bell';
