// server/src/controllers/superadminSearch.controller.js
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
 *  - tickets: gated on `support_queue` — matches supportQueue.routes.js.
 *  - leads: gated on `leads` — matches superadmin.routes.js `/leads`.
 */
export async function globalSearch(req, res, next) {
  try {
    const term = (req.query.q || '').trim();
    const empty = { restaurants: [], orders: [], tickets: [], leads: [] };
    if (!term) return res.json(empty);

    const re = literalRegex(term);
    const out = { ...empty };

    const jobs = [];

    if (can(req.user, 'restaurants')) {
      jobs.push(
        Restaurant.find({ $or: [{ name: re }, { 'owner.email': re }, { 'owner.phone': re }, { slug: re }] })
          .select('name slug owner.email')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.restaurants = r; })
      );
    }

    if (can(req.user, 'restaurants')) {
      jobs.push(
        Order.find({ orderNumber: re })
          .select('orderNumber restaurantId total status createdAt')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.orders = r; })
      );
    }

    if (can(req.user, 'support_queue')) {
      jobs.push(
        SupportTicket.find({ subject: re })
          .select('subject status priority restaurantId createdAt')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.tickets = r; })
      );
    }

    if (can(req.user, 'leads')) {
      jobs.push(
        Lead.find({ $or: [{ name: re }, { restaurantName: re }, { email: re }, { phone: re }] })
          .select('name restaurantName pipelineStatus email')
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
