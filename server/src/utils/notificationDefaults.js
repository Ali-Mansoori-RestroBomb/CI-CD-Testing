/**
 * Centralized notification type catalog and defaults.
 *
 * NOTIFICATION_DEFAULTS: one entry per notification type.
 * mergeNotificationSettings(stored): deep-merges stored Restaurant.settings.notifications
 * over these defaults, returning a complete settings object safe for client consumption.
 */

/**
 * `ring` — keep ringing until a person deals with it, instead of one short tone.
 * OFF everywhere by default: a continuous bell is right for a counter that would
 * otherwise miss an order, and intolerable for a store that would not. La Tinns
 * asked for it on customer-app orders (2026-11-13); the client implements it in
 * services/ringAlert.js and stops on mark-read.
 */
export const NOTIFICATION_DEFAULTS = {
  pwa_order:      { enabled: true, sound: true, volume: 0.7, tone: 'rising',     reAlertMinutes: 1, ring: false },
  order_punched:  { enabled: true, sound: true, volume: 0.7, tone: 'soft',       reAlertMinutes: null },
  bill_asked:     { enabled: true, sound: true, volume: 0.7, tone: 'triple',     reAlertMinutes: 2 },
  waiter_call:    { enabled: true, sound: true, volume: 0.7, tone: 'chime',      reAlertMinutes: 1 },
  low_stock:      { enabled: true, sound: true, volume: 0.7, tone: 'lowdouble',  reAlertMinutes: 30 },
  expiring_stock: { enabled: true, sound: true, volume: 0.7, tone: 'descending', reAlertMinutes: 1440 },
};

/**
 * Deep-merge stored Restaurant.settings.notifications over NOTIFICATION_DEFAULTS.
 *
 * @param {object} [stored={}] — value of Restaurant.settings.notifications (may be empty or partial)
 * @returns {{ muteAll: boolean, types: Record<string, object> }}
 */
export function mergeNotificationSettings(stored = {}) {
  const types = {};
  for (const [k, d] of Object.entries(NOTIFICATION_DEFAULTS)) {
    types[k] = { ...d, ...(stored?.types?.[k] || {}) };
  }
  return { muteAll: !!stored?.muteAll, types };
}
