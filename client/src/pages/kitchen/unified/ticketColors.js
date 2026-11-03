/**
 * Ticket colours on the unified board (settings.kitchen.kds.ticketColors): a band
 * in the colour of the order's bucket and a PAID / NOT PAID tag, so the kitchen can
 * sort tickets at a glance. Off unless the store turns it on. Payment shows as paid
 * or not, not cash or UPI: at a store like Benne Podi Ahmedabad cash is marked hours
 * after the food has gone, so the kitchen can only ever know "paid already".
 *
 * Every colour takes white text at WCAG AA. server/src/models/Restaurant.js holds
 * the same names for validation; change one, change the other.
 */
export const TICKET_PALETTE = Object.freeze({
  blue: '#2563eb',
  red: '#dc2626',
  violet: '#7c3aed',
  teal: '#0f766e',
  orange: '#c2410c',
  pink: '#db2777',
  green: '#15803d',
  slate: '#334155',
});

export const TICKET_BUCKETS = Object.freeze([
  { key: 'dineIn', label: 'Dine-in' },
  { key: 'takeaway', label: 'Takeaway' },
  { key: 'counter', label: 'Counter / kiosk' },
  { key: 'delivery', label: 'Delivery' },
  { key: 'aggregator', label: 'Swiggy / Zomato' },
]);

export const DEFAULT_TICKET_COLORS = Object.freeze({
  dineIn: 'blue', takeaway: 'red', counter: 'violet', delivery: 'orange', aggregator: 'pink',
});

/** Paid only once the money has landed: a paymentMethod alone can be stamped earlier. */
export const isPaid = (order) => order?.payment?.status === 'paid';

/** The more specific bucket wins: a kiosk order marked takeaway is Takeaway. */
export function ticketBucket(order) {
  if (order?.source === 'swiggy' || order?.source === 'zomato') return 'aggregator';
  if (order?.isTakeaway) return 'takeaway';
  if (order?.orderType === 'delivery') return 'delivery';
  if (order?.orderType === 'dine_in') return 'dineIn';
  return 'counter';
}

/** `{ color, paid }` for a ticket's band, or null when the store has it off. */
export function ticketBand(order, settings) {
  if (settings?.enabled !== true) return null;
  const bucket = ticketBucket(order);
  return {
    color: TICKET_PALETTE[settings[bucket]] || TICKET_PALETTE[DEFAULT_TICKET_COLORS[bucket]],
    paid: isPaid(order),
  };
}
