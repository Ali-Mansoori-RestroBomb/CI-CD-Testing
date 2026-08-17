// client/src/pages/kitchen/components/OrderAge.jsx
// When the order landed, and how long it has been waiting — both, on one line.
//
// A counter order that was settled but never marked done stays on the pickup
// board indefinitely. Showing the arrival clock time lets staff match the card
// to the customer in front of them; showing the elapsed wait (and tinting it
// once it runs long) is what makes a stale card announce itself instead of
// blending into the queue.
import { elapsed, arrivedAt } from '../kitchenUtils.js';

const ClockIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

/**
 * @param {string|Date} createdAt   when the order was punched
 * @param {number} warnAfterMin     minutes of waiting after which the card is flagged
 * @param {string} timeZone         outlet timezone; defaults to the device clock
 * @param {string} locale           defaults to the device locale
 */
export default function OrderAge({ createdAt, warnAfterMin = 30, timeZone, locale, className = '' }) {
  if (!createdAt) return null;

  const waitedMin = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));
  const stale = waitedMin >= warnAfterMin;

  return (
    <p
      {...(stale ? { 'data-stale': 'true' } : {})}
      className={`mt-1 flex items-center gap-1 text-xs ${stale ? 'font-semibold text-amber-700' : 'text-gray-500'} ${className}`}
      title={stale ? `Waiting ${elapsed(createdAt)} — check whether this order was already collected` : undefined}
    >
      <ClockIcon />
      <span>{arrivedAt(createdAt, locale, timeZone)}</span>
      <span aria-hidden>·</span>
      <span>{elapsed(createdAt)} ago</span>
    </p>
  );
}
