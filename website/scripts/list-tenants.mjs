/**
 * Print every tenant in production with the signals needed to judge whether
 * it is a real, live customer.
 *
 * READ-ONLY, and unlike `npm run stats` it writes nothing at all — no file, no
 * document. It exists so the question "who is actually live?" gets answered by
 * looking at the data before anything is published, rather than by a name
 * regex guessing.
 *
 * Usage:
 *   npm run tenants
 *   npm run tenants -- --csv        machine-readable, for pasting into a sheet
 */
import { MongoClient } from 'mongodb';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const asCsv = process.argv.includes('--csv');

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

/** The same list fetch-stats.mjs excludes, so the table and the page agree. */
const EXCLUDED = JSON.parse(readFileSync(resolve(here, '../data/excluded-tenants.json'), 'utf8'));
const notACustomer = (name) => {
  const n = (name || '').trim();
  if (n in EXCLUDED.exact) return EXCLUDED.exact[n];
  for (const [prefix, why] of Object.entries(EXCLUDED.prefixes)) {
    if (n.startsWith(prefix)) return why;
  }
  return null;
};

const client = new MongoClient(getUri());
await client.connect();
const db = client.db();

const now = Date.now();
const d30 = new Date(now - 30 * 24 * 60 * 60 * 1000);
const d7 = new Date(now - 7 * 24 * 60 * 60 * 1000);

const [all, recent, week] = await Promise.all([
  db.collection('orders').aggregate([
    { $group: { _id: '$restaurantId', n: { $sum: 1 }, last: { $max: '$createdAt' } } },
  ]).toArray(),
  db.collection('orders').aggregate([
    { $match: { createdAt: { $gte: d30 } } },
    { $group: { _id: '$restaurantId', n: { $sum: 1 } } },
  ]).toArray(),
  db.collection('orders').aggregate([
    { $match: { createdAt: { $gte: d7 } } },
    { $group: { _id: '$restaurantId', n: { $sum: 1 } } },
  ]).toArray(),
]);

const idx = (rows) => new Map(rows.map((r) => [String(r._id), r]));
const A = idx(all);
const R = idx(recent);
const W = idx(week);

const restaurants = await db.collection('restaurants')
  .find({}, { projection: { name: 1, city: 1, segment: 1, 'plan.tier': 1, 'plan.isActive': 1, isSuspended: 1, createdAt: 1 } })
  .toArray();

const rows = restaurants.map((r) => {
  const id = String(r._id);
  const a = A.get(id);
  return {
    id,
    name: (r.name || '(unnamed)').trim(),
    city: (r.city || '').trim(),
    segment: r.segment || '',
    tier: r.plan?.tier || '—',
    active: r.plan?.isActive === true,
    suspended: r.isSuspended === true,
    total: a?.n || 0,
    d30: R.get(id)?.n || 0,
    d7: W.get(id)?.n || 0,
    last: a?.last ? new Date(a.last).toISOString().slice(0, 10) : '',
    created: r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : '',
    ours: notACustomer(r.name),
  };
}).sort((a, b) => b.d30 - a.d30 || b.total - a.total);

const customers = rows.filter((r) => !r.ours);
const live = customers.filter((r) => r.d30 > 0 && !r.suspended);

if (asCsv) {
  console.log('name,city,segment,tier,activePlan,suspended,totalOrders,orders30d,orders7d,lastOrder,created,id');
  for (const r of rows) {
    console.log([r.name, r.city, r.segment, r.tier, r.active, r.suspended, r.total, r.d30, r.d7, r.last, r.created, r.id]
      .map((v) => (typeof v === 'string' && v.includes(',') ? `"${v}"` : v)).join(','));
  }
} else {
  const w = (s, n) => String(s).slice(0, n).padEnd(n);
  const n = (v, len) => String(v).padStart(len);
  console.log(`\n${rows.length} tenants in production\n`);
  console.log(`${w('#', 3)}${w('restaurant', 36)}${w('city', 16)}${w('tier', 11)}${n('total', 7)}${n('30d', 6)}${n('7d', 5)}  ${w('last order', 12)}${w('created', 12)}flags`);
  console.log('─'.repeat(122));
  rows.forEach((r, i) => {
    const flags = [
      r.ours ? 'OURS' : '',
      r.active ? 'plan-on' : 'plan-OFF',
      r.suspended ? 'SUSPENDED' : '',
      !r.ours && r.d30 > 0 && !r.suspended ? 'LIVE' : '',
    ].filter(Boolean).join(' ');
    console.log(`${w(i + 1, 3)}${w(r.name, 36)}${w(r.city, 16)}${w(r.tier, 11)}${n(r.total, 7)}${n(r.d30, 6)}${n(r.d7, 5)}  ${w(r.last || '—', 12)}${w(r.created || '—', 12)}${flags}`);
  });

  const sum = (rs, f) => rs.reduce((t, r) => t + f(r), 0);
  console.log('─'.repeat(122));
  console.log(`${rows.length} tenants — ${rows.filter((r) => r.ours).length} ours, ${customers.length} customers`);
  console.log(`of the customers: ${customers.filter((r) => r.active).length} on a plan · `
    + `${live.length} LIVE (ordered in 30d) · ${customers.filter((r) => r.d7 > 0).length} ordered in 7d · `
    + `${customers.filter((r) => r.total === 0).length} never ordered · `
    + `${customers.filter((r) => r.total > 0 && r.d30 === 0).length} gone quiet`);
  console.log(`customer orders: ${sum(customers, (r) => r.total)} all time · ${sum(customers, (r) => r.d30)} in 30d · ${sum(customers, (r) => r.d7)} in 7d`);
  console.log(`\nthe page publishes: ${live.length} outlets live, ${sum(customers, (r) => r.total)} orders processed\n`);
}

await client.close();
