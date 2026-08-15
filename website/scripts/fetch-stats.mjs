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
 * Tenants that exist for our own purposes rather than for a customer's.
 * Matching on name is crude, so every exclusion is printed rather than
 * silently applied — a real restaurant called "Test Kitchen" should be caught
 * by a human reading the output, not by the regex being cleverer.
 */
const NOT_A_CUSTOMER = /\b(demo|test|sample|dummy|dev|staging|trial|corner cafe|restrobomb|widski)\b/i;

/** A brand is on the page only if it actually traded recently. */
const TRADING_DAYS = 30;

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

// The headline counts exclude our own tenants too, not just the marquee. Demo
// accounts built for sales pitches carry real orders, and counting them makes
// "orders processed" a number about us rather than about our customers.
const internalIds = (await db.collection('restaurants')
  .find({}, { projection: { name: 1 } })
  .toArray())
  .filter((r) => NOT_A_CUSTOMER.test(r.name || ''))
  .map((r) => r._id);

const realTenant = { restaurantId: { $nin: internalIds } };

const [outletsLive, ordersProcessed, billsGenerated] = await Promise.all([
  db.collection('restaurants').countDocuments({ 'plan.isActive': true, _id: { $nin: internalIds } }),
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
    internal: NOT_A_CUSTOMER.test(name),
  };
});

const trading = assessed.filter((r) => r.last && r.last >= since && !r.suspended);
const publishable = trading.filter((r) => r.activePlan && !r.internal && r.name);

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

console.log(
  `\n${assessed.length} tenants (${internalIds.length} of them ours, excluded everywhere) · `
  + `${outletsLive} customer outlets on an active plan · ${trading.length} traded in the last ${TRADING_DAYS} days\n`,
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

const excluded = trading.filter((r) => !publishable.includes(r));
if (excluded.length) {
  console.log('\nexcluded (traded recently but not published):');
  for (const r of excluded) {
    const why = [r.internal && 'looks internal', !r.activePlan && 'plan inactive', !r.name && 'unnamed'].filter(Boolean);
    console.log(`  ${r.name || '(unnamed)'} — ${why.join(', ')}`);
  }
}

console.log(`\ncities: ${cities.join(', ') || '(none recorded)'}`);
console.log('   ↑ check data/site.js trustLine still describes this spread.\n');

const stats = {
  outletsLive,
  ordersProcessed,
  billsGenerated,
  // Not rendered. Recorded because "on an active plan" and "actually taking
  // orders" are different numbers, and the gap is worth being able to see.
  outletsTrading: trading.length,
  fetchedAt: new Date().toISOString(),
};
writeFileSync(resolve(here, '../data/stats.json'), `${JSON.stringify(stats, null, 2)}\n`);

writeFileSync(
  resolve(here, '../data/customers.json'),
  `${JSON.stringify({
    names,
    cities,
    criteria: `active plan, not suspended, at least one order in the last ${TRADING_DAYS} days`,
    fetchedAt: new Date().toISOString(),
  }, null, 2)}\n`,
);

console.log('stats.json:', JSON.stringify(stats));
console.log(`customers.json: ${names.length} names`);
await client.close();
