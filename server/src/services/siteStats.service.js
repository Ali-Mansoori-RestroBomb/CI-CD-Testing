/**
 * The two cumulative numbers the marketing site shows live: orders processed
 * and bills generated. Served unauthenticated by GET /public/site-stats.
 *
 * Counted exactly as website/scripts/fetch-stats.mjs counts them at build time
 * — every order outside our own tenants, and of those the served/delivered
 * ones — so the figure baked into the page and the live one agree. Totals
 * only: nothing per restaurant leaves this function.
 *
 * Cached for CACHE_MS per process, and concurrent callers share one in-flight
 * query, so however many visitors the site has, Mongo sees at most one count
 * pair per minute per worker. A failed refresh keeps serving the last good
 * figure rather than an error.
 */
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { internalTenantReason } from '../cms/pure/internalTenants.js';

export const CACHE_MS = 60 * 1000;

let cached = null; // { value, at }
let inFlight = null;

async function compute() {
  const tenants = await Restaurant.find({}).select('name').lean();
  const internalIds = tenants.filter((r) => internalTenantReason(r.name)).map((r) => r._id);
  const realTenant = { restaurantId: { $nin: internalIds } };
  const [ordersProcessed, billsGenerated] = await Promise.all([
    Order.countDocuments(realTenant),
    Order.countDocuments({ ...realTenant, status: { $in: ['served', 'delivered'] } }),
  ]);
  return { ordersProcessed, billsGenerated };
}

export async function getSiteStats({ now = Date.now() } = {}) {
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  if (!inFlight) {
    inFlight = compute()
      .then((value) => {
        cached = { value: { ...value, updatedAt: new Date(now).toISOString() }, at: now };
        return cached.value;
      })
      .catch((err) => {
        if (cached) return cached.value;
        throw err;
      })
      .finally(() => { inFlight = null; });
  }
  return inFlight;
}

/** Tests only. */
export function _resetSiteStatsCache() {
  cached = null;
  inFlight = null;
}
