/**
 * What the payment line on a bill should say.
 *
 * Two renderers print bills — the server ESC/POS builder and the client's
 * browser-print builder — and they must agree, so the rule lives here as one
 * pure function rather than as two near-identical conditionals.
 *
 * Previously a bill printed "Paid via Cash" when settled and **nothing at all**
 * when unpaid, so a counter handing over a kiosk order had no way to tell from
 * the slip whether money had been taken.
 */

/** Intake channels where the CUSTOMER placed the order, not a staff member. */
const SELF_SERVICE_INTAKE = new Set(['self_qr', 'kiosk', 'qr_dinein', 'online']);

/** Tenders that mean "not settled yet, collect at the counter". */
const COUNTER_TENDERS = new Set(['cash', 'manual', '', null, undefined]);

const METHOD_LABEL = {
  cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online', manual: 'Manual',
  razorpay: 'Online', cashfree: 'Online', phonepe: 'PhonePe', paytm: 'Paytm',
};

/**
 * @param {object} order
 * @returns {{ paid: boolean, statusLabel: 'PAID'|'UNPAID', methodLabel: string|null, payAtCounter: boolean }}
 */
export function billPaymentState(order) {
  const o = order || {};
  const paid = o.payment?.status === 'paid';
  const method = o.paymentMethod ?? o.payment?.method ?? null;

  // "Pay at counter" is only meaningful when the customer ordered it themselves
  // AND nobody has taken the money yet. A staff-punched (pos) order is already at
  // the counter, so the line would be noise.
  const payAtCounter =
    !paid && SELF_SERVICE_INTAKE.has(o.intake) && COUNTER_TENDERS.has(method);

  return {
    paid,
    statusLabel: paid ? 'PAID' : 'UNPAID',
    // Only name a tender once it has actually been collected — printing
    // "Cash" on an unpaid bill reads as though it was already taken.
    methodLabel: paid ? (METHOD_LABEL[method] || method || null) : null,
    payAtCounter,
  };
}
