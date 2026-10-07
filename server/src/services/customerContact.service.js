import Customer from '../models/Customer.js';
import Order from '../models/Order.js';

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

/**
 * Attribute an order to its Customer by phone: create or enrich the Customer
 * (fill a blank name, never overwrite a real one) and link the order.
 *
 * `countOrder` also bumps orderCount / totalSpend / lastOrderAt — pass false for
 * an order that may never happen (awaiting approval or prepayment) so an
 * abandoned order does not inflate the customer's history.
 *
 * Shared by the POS punch (createManualOrder) and every customer-placed order
 * (createOrder: kiosk, self-order / dine-in QR, customer PWA) plus the kiosk's
 * "add your number" on the token screen. Before this, only the POS saved
 * customers: Benne Podi Ahmedabad had 61 distinct kiosk phone numbers on 76
 * orders and 0 of them on its Customers page (2026-10-05).
 *
 * Best-effort: returns the Customer or null, never throws.
 */
export async function attributeOrderToCustomer(order, { countOrder = true } = {}) {
  try {
    const phone = String(order?.customerPhone || '').trim();
    if (!phone || !order?.restaurantId || !order?._id) return null;
    let cust;
    if (countOrder) {
      const nm = String(order.customerName || '').trim();
      const at = order.createdAt || new Date();
      // restaurantId + phone come from the (Mongoose-cast) filter on upsert — never
      // set them in the pipeline (no schema casting there; see upsertCustomerContact).
      cust = await Customer.findOneAndUpdate(
        { restaurantId: order.restaurantId, phone },
        [
          {
            $set: {
              name: { $cond: [{ $in: [{ $ifNull: ['$name', ''] }, ['', null]] }, nm, '$name'] },
              orderCount: { $add: [{ $ifNull: ['$orderCount', 0] }, 1] },
              totalSpend: { $add: [{ $ifNull: ['$totalSpend', 0] }, order.total || 0] },
              lastOrderAt: at,
              lastOrderId: order._id,
              // Pipeline upserts skip schema defaults; lastSeenAt is the Customers
              // page's default sort ("Last visit"), so set it explicitly.
              lastSeenAt: at,
              firstSeenAt: { $ifNull: ['$firstSeenAt', at] },
            },
          },
        ],
        { new: true, upsert: true },
      );
    } else {
      cust = await upsertCustomerContact(order.restaurantId, { phone, name: order.customerName });
    }
    if (cust?._id) {
      order.customerId = cust._id;
      await Order.updateOne({ _id: order._id, restaurantId: order.restaurantId }, { $set: { customerId: cust._id } });
    }
    return cust || null;
  } catch (err) {
    console.error('[customer] attribution failed for order', order?._id?.toString(), '—', err?.message);
    return null;
  }
}
