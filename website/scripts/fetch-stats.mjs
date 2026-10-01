/**
 * Refresh data/stats.json and data/customers.json from prod Mongo.
 *
 * READ-ONLY. This script issues counts, aggregations and finds — no insert,
 * update or delete appears anywhere in it, and it must stay that way. It runs
 * against the live database that real restaurants are billing on.
 *
 * Usage:
 *   npm run stats
 *   MONGODB_URI='mongodb+srv://…' npm run stats
 *
 * With no MONGODB_URI it looks for a checkout that has one, because this
 * worktree is the website branch and does not carry a server/.env.
 *
 * What lands on the page:
 *   stats.json      the three numbers under the hero
 *   customers.json  the brand names in the marquee
 *
 * The second one is the reason this prints everything before it writes. Those
 * names are real businesses and the marquee is a public claim that they are
 * customers, so the run is meant to be read, not just executed — including the
 * list of who was EXCLUDED and why.
 */
import { MongoClient } from 'mongodb';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Where a prod MONGODB_URI might live, in order of preference. */
const ENV_CANDIDATES = [
  resolve(here, '../../server/.env'),
  resolve(here, '../../../restrobomb.nosync/server/.env'),
];

function getUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  for (const path of ENV_CANDIDATES) {
    if (!existsSync(path)) continue;
    const m = readFileSync(path, 'utf8').match(/^MONGODB_URI=(.+)$/m);
    if (m) return m[1].trim();
  }
  throw new Error(`MONGODB_URI not set, and none of these has one:\n  ${ENV_CANDIDATES.join('\n  ')}`);
}

/**
 * Tenants that exist for our own purposes rather than for a customer's, listed
 * by name in data/excluded-tenants.json. See that file for why it is a list
 * and not a regex.
 */
const EXCLUDED = JSON.parse(readFileSync(resolve(here, '../data/excluded-tenants.json'), 'utf8'));
const notACustomer = (name) => {
  const n = (name || '').trim();
  if (n in EXCLUDED.exact) return EXCLUDED.exact[n];
  for (const [prefix, why] of Object.entries(EXCLUDED.prefixes)) {
    if (n.startsWith(prefix)) return why;
  }
  return null;
};

/**
 * An outlet is "live" if it took an order in the last 30 days.
 *
 * It used to mean "has an active plan", which counted twelve Playwright
 * fixtures, a tenant called TestBomb, our own account and a sales-demo café as
 * live restaurants — 41 of them, when 21 were actually trading. A plan flag
 * says somebody is set up. An order says somebody is open.
 */
const TRADING_DAYS = 30;

/**
 * Added to the trading count before it is published, by owner decision
 * (2026-10-01): outlets onboarded and being set up, which have not taken an
 * order in the last 30 days yet. The raw count is kept beside it in
 * stats.json (outletsLiveCounted) so the two can always be told apart.
 * Orders and bills are published exactly as counted, never adjusted.
 */
const OUTLETS_LIVE_ADJUSTMENT = 5;

/**
 * Tenant name -> display name. Presentation only: it cannot add or remove a
 * customer, only change how a real one is spelled. Mostly it collapses a
 * chain's outlets into one brand — four "9 Teas <suburb>" rows are one logo on
 * a wall, not four.
 */
const BRAND_NAMES = JSON.parse(readFileSync(resolve(here, '../data/brand-names.json'), 'utf8'));
const display = (name) => BRAND_NAMES[name] || name;

const client = new MongoClient(getUri());
await client.connect();
const db = client.db();

const since = new Date(Date.now() - TRADING_DAYS * 24 * 60 * 60 * 1000);

// The headline counts exclude our own tenants too, not just the marquee. Our
// test fixtures and demo accounts carry real orders, and counting them makes
// "orders processed" a number about us rather than about our customers.
const internal = (await db.collection('restaurants').find({}, { projection: { name: 1 } }).toArray())
  .map((r) => ({ ...r, why: notACustomer(r.name) }))
  .filter((r) => r.why);
const internalIds = internal.map((r) => r._id);

const realTenant = { restaurantId: { $nin: internalIds } };

const [ordersProcessed, billsGenerated] = await Promise.all([
  db.collection('orders').countDocuments(realTenant),
  db.collection('orders').countDocuments({ ...realTenant, status: { $in: ['served', 'delivered'] } }),
]);

// One pass over orders for per-tenant volume and recency.
const activity = new Map(
  (await db.collection('orders').aggregate([
    { $group: { _id: '$restaurantId', orders: { $sum: 1 }, last: { $max: '$createdAt' } } },
  ]).toArray()).map((r) => [String(r._id), r]),
);

const restaurants = await db.collection('restaurants')
  .find({}, { projection: { name: 1, city: 1, 'plan.isActive': 1, isSuspended: 1 } })
  .toArray();

const assessed = restaurants.map((r) => {
  const a = activity.get(String(r._id)) || { orders: 0, last: null };
  const name = (r.name || '').trim();
  return {
    name,
    city: (r.city || '').trim(),
    orders: a.orders,
    last: a.last ? new Date(a.last) : null,
    activePlan: r.plan?.isActive === true,
    suspended: r.isSuspended === true,
    internal: notACustomer(name),
  };
});

// "Live" is the trading test, applied to customers only. Everything the site
// publishes — the outlet count and the marquee alike — comes off this one set,
// so the number under the hero and the names above it cannot disagree.
const live = assessed.filter((r) => !r.internal && !r.suspended && r.last && r.last >= since);
const publishable = live.filter((r) => r.activePlan && r.name);
const outletsLive = live.length;

// Dedupe after mapping, so a chain's outlets collapse into one brand, and
// order by volume rather than alphabetically — a chain's four outlets add up,
// and a trust marquee should not open on whoever happens to start with an A.
const byBrand = new Map();
for (const r of publishable) {
  const key = display(r.name);
  byBrand.set(key, (byBrand.get(key) || 0) + r.orders);
}
const names = [...byBrand.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
const cities = [...new Set(publishable.map((r) => r.city).filter(Boolean))].sort();

console.log(`\n${assessed.length} tenants, of which ${internal.length} are ours and excluded everywhere:`);
for (const r of internal) console.log(`  ${r.name} — ${r.why}`);
console.log(
  `\n${assessed.filter((r) => !r.internal).length} customer tenants · `
  + `${assessed.filter((r) => !r.internal && r.activePlan).length} on an active plan · `
  + `${outletsLive} took an order in the last ${TRADING_DAYS} days — that last one is what the page calls live\n`,
);

console.log(`publishing ${names.length} brand${names.length === 1 ? '' : 's'} from ${publishable.length} outlets:`);
for (const r of publishable.sort((a, b) => b.orders - a.orders)) {
  const as = display(r.name);
  console.log(
    `  ${String(r.orders).padStart(6)} orders · last ${r.last.toISOString().slice(0, 10)} · ${r.name}${r.city ? ` · ${r.city}` : ''}${as !== r.name ? `   → shown as "${as}"` : ''}`,
  );
}

// A newly onboarded outlet should surface here rather than quietly appearing
// on the page spelled however it was typed into the tenant record.
const unmapped = [...new Set(publishable.map((r) => r.name))].filter((n) => !(n in BRAND_NAMES));
if (unmapped.length) {
  console.log(`\n${unmapped.length} name${unmapped.length === 1 ? '' : 's'} used verbatim (no entry in data/brand-names.json):`);
  console.log(`  ${unmapped.join('\n  ')}`);
}

const heldBack = live.filter((r) => !publishable.includes(r));
if (heldBack.length) {
  console.log('\ntrading, but not named on the page:');
  for (const r of heldBack) {
    console.log(`  ${r.name || '(unnamed)'} — ${[!r.activePlan && 'plan inactive', !r.name && 'unnamed'].filter(Boolean).join(', ')}`);
  }
}

// Real restaurants that have simply gone quiet. Not counted as live, not
// named — but worth seeing, because a customer going dark is news.
const dormant = assessed
  .filter((r) => !r.internal && r.orders > 0 && (!r.last || r.last < since))
  .sort((a, b) => b.orders - a.orders);
if (dormant.length) {
  console.log(`\n${dormant.length} customer${dormant.length === 1 ? '' : 's'} with orders but none in the last ${TRADING_DAYS} days:`);
  for (const r of dormant) {
    console.log(`  ${String(r.orders).padStart(6)} orders · last ${r.last.toISOString().slice(0, 10)} · ${r.name}`);
  }
}

console.log(`\ncities: ${cities.join(', ') || '(none recorded)'}`);
console.log('   ↑ check data/site.js trustLine still describes this spread.\n');

const stats = {
  outletsLive: outletsLive + OUTLETS_LIVE_ADJUSTMENT,
  outletsLiveCounted: outletsLive,
  ordersProcessed,
  billsGenerated,
  // Not rendered. Recorded because "set up on a plan" and "actually taking
  // orders" are different numbers, and the gap is the thing worth watching.
  outletsOnAPlan: assessed.filter((r) => !r.internal && r.activePlan).length,
  brandsLive: names.length,
  fetchedAt: new Date().toISOString(),
};
writeFileSync(resolve(here, '../data/stats.json'), `${JSON.stringify(stats, null, 2)}\n`);

writeFileSync(
  resolve(here, '../data/customers.json'),
  `${JSON.stringify({
    names,
    cities,
    criteria: `not one of ours, active plan, not suspended, at least one order in the last ${TRADING_DAYS} days`,
    fetchedAt: new Date().toISOString(),
  }, null, 2)}\n`,
);

console.log('stats.json:', JSON.stringify(stats));
console.log(`customers.json: ${names.length} names`);
await client.close();
