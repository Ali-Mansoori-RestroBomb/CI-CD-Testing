import axiosInstance from './axiosInstance.js';

/**
 * Transfer an open dine-in session from one table to another (free) table.
 * POST /restaurants/:restaurantId/tables/:tableId/transfer-session
 * @param {string} restaurantId
 * @param {string} sourceTableId  — the table currently holding the session
 * @param {string} targetTableId  — the free destination table
 * @returns {Promise<{ ok: boolean, session: object, movedOrders: number }>}
 */
export async function transferTableSession(restaurantId, sourceTableId, targetTableId, { merge = false } = {}) {
  const res = await axiosInstance.post(
    `/restaurants/${restaurantId}/tables/${sourceTableId}/transfer-session`,
    merge ? { targetTableId, merge: true } : { targetTableId }
  );
  return res.data;
}

/**
 * Record that a bill was printed for this table's open session (drives the
 * "Bill printed" tile). Idempotent server-side; no open/unpaid session answers
 * `stamped: false`.
 * POST /restaurants/:restaurantId/tables/:tableId/bill-printed
 * @returns {Promise<{ ok: boolean, stamped: boolean }>}
 */
export async function reportBillPrinted(restaurantId, tableId) {
  const res = await axiosInstance.post(
    `/restaurants/${restaurantId}/tables/${tableId}/bill-printed`
  );
  return res.data;
}

/**
 * Preview a transfer's zone re-pricing without committing.
 * POST /restaurants/:restaurantId/tables/:tableId/transfer-preview
 * @returns {Promise<{ zoneChanged:boolean, targetZone:string, oldTotal:number, newTotal:number, changedLines:Array }>}
 */
export async function previewTableTransfer(restaurantId, sourceTableId, targetTableId) {
  const res = await axiosInstance.post(
    `/restaurants/${restaurantId}/tables/${sourceTableId}/transfer-preview`,
    { targetTableId }
  );
  return res.data;
}

/**
 * The party a host most recently seated at this table off the waitlist (within
 * the last hour), so the punch screen can offer their name/phone instead of
 * asking the guest to repeat themselves.
 * GET /restaurants/:restaurantId/tables/:tableId/pending-waitlist-guest
 * @returns {Promise<{name: string|null, phone: string|null}|null>}
 */
export async function getPendingWaitlistGuest(restaurantId, tableId) {
  const res = await axiosInstance.get(
    `/restaurants/${restaurantId}/tables/${tableId}/pending-waitlist-guest`
  );
  return res.data?.guest ?? null;
}

/**
 * End a Seated table's session (somebody scanned the QR and never ordered).
 * The server only stamps endedAt/closedBy when the session has no live orders;
 * it never records a paid session for a table that bought nothing.
 * POST /restaurants/:restaurantId/tables/:tableId/close-session
 */
export async function clearTableSession(restaurantId, tableId) {
  const res = await axiosInstance.post(
    `/restaurants/${restaurantId}/tables/${tableId}/close-session`
  );
  return res.data;
}

/**
 * #308: mark a waiter / assistance call as attended.
 * POST /restaurants/:restaurantId/tables/:tableId/assistance/clear
 *
 * Idempotent on the server — two waiters both tapping Attended is the normal
 * case, and the second gets a 200 with `cleared: 0`, not an error.
 *
 * @param {string} restaurantId
 * @param {string} tableId
 * @returns {Promise<{ ok: boolean, cleared: number }>}
 */
export async function clearAssistance(restaurantId, tableId) {
  const res = await axiosInstance.post(
    `/restaurants/${restaurantId}/tables/${tableId}/assistance/clear`,
  );
  return res.data;
}
