// server/src/controllers/superadminSearch.controller.js
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import SupportTicket from '../models/SupportTicket.js';
import Lead from '../models/Lead.js';

const PER_CATEGORY = 5;

/** Escape regex metacharacters so a query is matched as literal text. */
function literalRegex(term) {
  return new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

function can(user, permission) {
  if (!user) return false;
  if (user.role === 'root') return true;
  return (user.permissions || []).includes(permission);
}

/**
 * One search box across the panel. Support staff currently have to guess which
 * list a thing lives in before they can look for it.
 *
 * Each category is permission-filtered, so results never leak a surface the
 * caller could not open anyway:
 *  - restaurants + orders: gated on `restaurants` — matches restaurantDetail's
 *    own guard, which is the only other surface that exposes Order rows in the
 *    panel (recentOrders on GET /restaurants/:id/detail).
 *  - tickets: gated on `support_queue` — matches supportQueue.routes.js. That
 *    surface already populates `restaurantId.name` onto every ticket/complaint
 *    row (supportQueue.controller.js), so a support_queue-only caller resolving
 *    a restaurant-name match internally here (to filter tickets, never returned
 *    as a `restaurants` result) exposes nothing they couldn't already see.
 *  - leads: gated on `leads` — matches superadmin.routes.js `/leads`.
 */
export async function globalSearch(req, res, next) {
  try {
    // req.query.q can be a non-string — Express/qs parses `?q[$ne]=` into an object
    // and repeated `?q=a&q=b` into an array. Both are truthy, so a bare `.trim()`
    // would throw. Coerce first; a weird shape just becomes a literal string that
    // matches nothing, not a 500.
    const term = String(req.query.q || '').trim();
    const empty = { restaurants: [], orders: [], tickets: [], leads: [] };
    if (!term) return res.json(empty);

    const re = literalRegex(term);
    const idMatch = mongoose.isValidObjectId(term) ? term : null;
    const out = { ...empty };

    const jobs = [];

    const canRestaurants = can(req.user, 'restaurants');
    const canTickets = can(req.user, 'support_queue');

    // Restaurant match: populates the `restaurants` category directly (when
    // permitted), and is reused — restaurantId only, never the fetched fields —
    // to resolve "ticket from restaurant X" lookups, so a caller with both
    // permissions doesn't pay for the same Restaurant query twice.
    //
    // `.exec()` here (not just `.lean()`) matters: a Mongoose Query is a one-shot
    // thenable — calling `.then()` on the same Query instance twice throws "Query
    // was already executed". `.exec()` returns a genuine Promise, which multiple
    // `.then()` subscribers (the restaurants job and the tickets job below) can
    // safely share.
    const restaurantMatch =
      canRestaurants || canTickets
        ? Restaurant.find({ $or: [{ name: re }, { 'owner.email': re }, { 'owner.phone': re }, { slug: re }] })
            .select('name slug owner.email owner.phone')
            .limit(PER_CATEGORY)
            .lean()
            .exec()
        : null;

    if (canRestaurants) {
      jobs.push(restaurantMatch.then((r) => { out.restaurants = r; }));
    }

    if (canRestaurants) {
      jobs.push(
        Order.find({ $or: [{ orderNumber: re }, ...(idMatch ? [{ _id: idMatch }] : [])] })
          .select('orderNumber restaurantId total status createdAt')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.orders = r; })
      );
    }

    if (canTickets) {
      jobs.push(
        restaurantMatch
          .then((matchedRestaurants) => {
            const restaurantIds = matchedRestaurants.map((r) => r._id);
            return SupportTicket.find({
              $or: [
                { subject: re },
                ...(restaurantIds.length ? [{ restaurantId: { $in: restaurantIds } }] : []),
                ...(idMatch ? [{ _id: idMatch }] : []),
              ],
            })
              .select('subject status priority restaurantId createdAt')
              .limit(PER_CATEGORY)
              .lean();
          })
          .then((r) => { out.tickets = r; })
      );
    }

    if (can(req.user, 'leads')) {
      jobs.push(
        Lead.find({ $or: [{ name: re }, { restaurantName: re }, { email: re }, { phone: re }] })
          .select('name restaurantName pipelineStatus email phone')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.leads = r; })
      );
    }

    await Promise.all(jobs);
    res.json(out);
  } catch (err) {
    next(err);
  }
}
