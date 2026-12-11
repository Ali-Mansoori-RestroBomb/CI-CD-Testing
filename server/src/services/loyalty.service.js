import Customer from '../models/Customer.js';
import LoyaltyTransaction from '../models/LoyaltyTransaction.js';
import { hasPlanFeature } from '../config/plans.js';

/**
 * Returns true when the restaurant has loyalty enabled in settings AND the plan
 * includes the loyaltyProgram feature.
 */
function enabled(restaurant) {
  return (
    restaurant?.settings?.loyalty?.enabled === true &&
    hasPlanFeature(restaurant, 'loyaltyProgram')
  );
}

/** Strip all non-digit characters from a phone string. */
const norm = (p) => String(p ?? '').replace(/\D/g, '');

/**
 * Find a customer by id, or find-or-create by normalized phone.
 * Returns null when neither identifier resolves.
 *
 * @param {ObjectId|string} restaurantId
 * @param {{ customerId?, phone?, name? }} opts
 * @returns {Promise<Customer|null>}
 */
export async function resolveCustomer(restaurantId, { customerId, phone, name } = {}) {
  if (customerId) {
    return Customer.findOne({ _id: customerId, restaurantId });
  }
  const ph = norm(phone);
  if (!ph) return null;
  return Customer.findOneAndUpdate(
    { restaurantId, phone: ph },
    { $setOnInsert: { restaurantId, phone: ph, name: name || '' } },
    { new: true, upsert: true }
  );
}

/**
 * Idempotent earn: credits floor(amount / 100 * earnPointsPer100) points.
 * De-duplication key is orderId or sessionId (whichever is provided).
 * Handles the 11000 unique-index race by rolling back the $inc and returning null.
 *
 * @returns {Promise<number|null>} Points credited, or null if skipped.
 */
export async function creditLoyaltyPoints({
  restaurant,
  customer,
  amount,
  orderId,
  sessionId,
  performedBy,
}) {
  if (!enabled(restaurant) || !customer || !(Number(amount) > 0)) return null;

  const restaurantId = restaurant._id;
  const dedupe = sessionId
    ? { sessionId, type: 'earn' }
    : { orderId, type: 'earn' };

  // Pre-check: if a txn already exists for this orderId/sessionId, bail out.
  if (await LoyaltyTransaction.findOne({ restaurantId, ...dedupe }).lean()) return null;

  const rate = Number(restaurant.settings.loyalty.earnPointsPer100) || 0;
  const points = Math.floor((Number(amount) / 100) * rate);
  if (points <= 0) return null;

  // Increment customer balance first.
  const updated = await Customer.findByIdAndUpdate(
    customer._id,
    { $inc: { loyaltyPoints: points } },
    { new: true }
  );

  // Write the audit txn. A concurrent earn with the same orderId/sessionId will
  // hit the partial unique index and throw code 11000 — we roll back the $inc.
  try {
    await LoyaltyTransaction.create({
      restaurantId,
      customerId: customer._id,
      type: 'earn',
      points,
      balanceAfter: updated.loyaltyPoints,
      orderId,
      sessionId,
      performedBy,
    });
  } catch (e) {
    if (e?.code === 11000) {
      await Customer.findByIdAndUpdate(customer._id, { $inc: { loyaltyPoints: -points } });
      return null;
    }
    throw e;
  }

  return points;
}

/**
 * Validate a redemption without mutating any state.
 * Throws an Error with .status === 400 on any invalid condition.
 *
 * When billSubtotal is provided, the effective points redeemed are clamped so
 * the discount cannot exceed the bill (prevents burning points with no value).
 * The minimum-points threshold is still checked against the ORIGINAL requested
 * amount — if the request is below min, it throws regardless of clamping.
 *
 * @param {object} restaurant
 * @param {object} customer
 * @param {number} points  - points the customer wants to redeem
 * @param {number|null} [billSubtotal] - pre-discount order/session subtotal
 * @returns {{ points: number, redeemAmount: number }}
 */
export function previewRedeem(restaurant, customer, points, billSubtotal) {
  const bad = (m) => {
    const e = new Error(m);
    e.status = 400;
    return e;
  };

  if (!enabled(restaurant)) throw bad('Loyalty not enabled');

  const requested = Math.floor(Number(points) || 0);
  const min = Number(restaurant.settings.loyalty.minRedeemPoints) || 0;
  if (requested <= 0 || requested < min) throw bad(`Minimum ${min} points to redeem`);
  if (!customer || (customer.loyaltyPoints || 0) < requested) throw bad('Not enough points');

  const value = Number(restaurant.settings.loyalty.redeemValuePerPoint) || 0;

  // Clamp effective points to what the bill can absorb.
  const maxByBill = billSubtotal != null && value > 0
    ? Math.floor(billSubtotal / value)
    : Infinity;
  const p = Math.min(requested, maxByBill);

  return { points: p, redeemAmount: Math.round(p * value) };
}

/**
 * Deduct points from the customer balance and log a redeem txn.
 * Callers MUST call previewRedeem first (or apply their own pre-validation).
 *
 * @returns {Promise<number>} New balance after deduction.
 */
export async function commitRedeem({
  restaurant,
  customer,
  points,
  orderId,
  sessionId,
  performedBy,
}) {
  if (!enabled(restaurant)) {
    const e = new Error('Loyalty not enabled');
    e.status = 400;
    throw e;
  }

  const p = Math.floor(Number(points) || 0);
  const updated = await Customer.findOneAndUpdate(
    { _id: customer._id, loyaltyPoints: { $gte: p } },
    { $inc: { loyaltyPoints: -p } },
    { new: true }
  );
  if (!updated) {
    const e = new Error('Not enough points');
    e.status = 400;
    throw e;
  }
  await LoyaltyTransaction.create({
    restaurantId: restaurant._id,
    customerId: customer._id,
    type: 'redeem',
    points: -p,
    balanceAfter: updated.loyaltyPoints,
    orderId,
    sessionId,
    performedBy,
    note: 'Loyalty redemption',
  });
  return updated.loyaltyPoints;
}

/**
 * Signed manual adjustment (positive = credit, negative = debit).
 * Rejects going below 0.
 *
 * @returns {Promise<number>} New balance after adjustment.
 */
export async function adjustLoyaltyPoints({
  restaurantId,
  customer,
  points,
  note,
  performedBy,
}) {
  const delta = Math.trunc(Number(points) || 0);

  if (delta === 0) {
    const e = new Error('points must be non-zero');
    e.status = 400;
    throw e;
  }

  const filter = { _id: customer._id, ...(delta < 0 ? { loyaltyPoints: { $gte: -delta } } : {}) };
  const updated = await Customer.findOneAndUpdate(
    filter,
    { $inc: { loyaltyPoints: delta } },
    { new: true }
  );
  if (!updated) {
    const e = new Error('Cannot reduce balance below 0');
    e.status = 400;
    throw e;
  }

  await LoyaltyTransaction.create({
    restaurantId,
    customerId: customer._id,
    type: 'adjust',
    points: delta,
    balanceAfter: updated.loyaltyPoints,
    note,
    performedBy,
  });

  return updated.loyaltyPoints;
}
