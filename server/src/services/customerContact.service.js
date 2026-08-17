import Customer from '../models/Customer.js';

/**
 * Upsert a Customer's contact details (name + phone) — WITHOUT touching order counters,
 * spend, or loyalty points. Fills a blank/missing name from `name`, but never overwrites
 * an already-stored real name. Best-effort: returns the customer, or null when there is
 * no usable phone.
 *
 * Used when a cashier saves customer details on a table / settle sheet: the name must
 * land on the Customer record (the Customers page), not only on the TableSession. The
 * loyalty `resolveCustomer` upsert only writes the name via `$setOnInsert`, so an
 * existing (or loyalty-created, name-less) customer would otherwise keep a blank name.
 *
 * @param {ObjectId|string} restaurantId
 * @param {{ phone?: string, name?: string }} contact
 * @returns {Promise<import('mongoose').Document|null>}
 */
export async function upsertCustomerContact(restaurantId, { phone, name } = {}) {
  const ph = String(phone || '').trim();
  if (!ph) return null;
  const nm = String(name || '').trim();
  const now = new Date();
  // NOTE: restaurantId + phone come from the (Mongoose-cast) filter on upsert — do NOT
  // set them inside the aggregation pipeline, or restaurantId would be stored as a raw
  // string (pipeline $set does no schema casting) and break every ObjectId match after.
  return Customer.findOneAndUpdate(
    { restaurantId, phone: ph },
    [
      {
        $set: {
          // Fill the name only when the stored one is missing/blank — never clobber a real name.
          name: { $cond: [{ $in: [{ $ifNull: ['$name', ''] }, ['', null]] }, nm, '$name'] },
          lastSeenAt: now,
          firstSeenAt: { $ifNull: ['$firstSeenAt', now] },
        },
      },
    ],
    { new: true, upsert: true },
  );
}
