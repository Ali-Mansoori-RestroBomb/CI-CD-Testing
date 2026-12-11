// Re-sequence daily Order # (tokenNumber) for ONE store, per business day, one token
// per bill (dine-in rounds share; counter orders each get one), ordered by time.
// Also resets DailyCounter to the true per-day max and drops orphan counter docs.
//
// SAFETY: only runs against restrobomb_test. Dry-run by default; pass --apply to write.
// Usage:  node resequence-tokens.mjs <slug> [--apply]
import 'dotenv/config';
import mongoose from 'mongoose';
import { businessDayOffsetMinutes } from './src/utils/operatingHours.js';
import { businessDayKey } from './src/utils/analyticsPeriod.js';

const SLUG = process.argv[2] || 'sk';
const APPLY = process.argv.includes('--apply');
const URI = process.env.MONGODB_URI_DEV;
if (!URI || !/restrobomb_test/.test(URI)) { console.error('SAFETY: MONGODB_URI_DEV must target restrobomb_test'); process.exit(1); }

const conn = await mongoose.createConnection(URI).asPromise();
const db = conn.db;
if (db.databaseName !== 'restrobomb_test') { console.error('SAFETY: not restrobomb_test'); process.exit(1); }

const r = await db.collection('restaurants').findOne({ slug: SLUG });
if (!r) { console.error(`No store with slug ${SLUG}`); process.exit(1); }
const rid = r._id;
const tz = r.settings?.timezone || 'Asia/Kolkata';
const offset = businessDayOffsetMinutes(r);
console.log(`Store: ${r.name} [${rid}]  offset=${offset}min  db=${db.databaseName}  ${APPLY ? 'APPLY' : 'DRY-RUN'}`);

const orders = await db.collection('orders')
  .find({ restaurantId: rid })
  .project({ _id: 1, sessionId: 1, createdAt: 1, roundSeq: 1, tokenNumber: 1, orderNumber: 1 })
  .sort({ createdAt: 1 }).toArray();

// Group orders into bills: one per session, else standalone per order.
const bills = new Map();
for (const o of orders) {
  const key = o.sessionId ? `s:${o.sessionId}` : `o:${o._id}`;
  let b = bills.get(key);
  if (!b) { b = { earliest: o.createdAt || new Date(0), orders: [] }; bills.set(key, b); }
  b.orders.push(o);
  if ((o.createdAt || new Date(0)) < b.earliest) b.earliest = o.createdAt || new Date(0);
}

// Order bills by time; assign a per-business-day sequential token.
const billList = [...bills.values()].sort((a, b) => new Date(a.earliest) - new Date(b.earliest));
const perDay = {};
const dayMax = {};
const updates = [];
for (const b of billList) {
  const dayKey = businessDayKey(b.earliest, tz, offset);
  const next = (perDay[dayKey] || 0) + 1;
  perDay[dayKey] = next;
  dayMax[dayKey] = next;
  for (const o of b.orders) updates.push({ orderId: o._id, token: next, oldToken: o.tokenNumber });
}

const changing = updates.filter((u) => u.oldToken !== u.token).length;
console.log(`Bills: ${billList.length}  Orders: ${orders.length}  Token changes: ${changing}/${updates.length}`);
console.log('New per-day max (last 8):', Object.entries(dayMax).sort().slice(-8).map(([k, v]) => `${k}=${v}`).join(', '));

// Show the current counter docs that will be corrected/removed.
const dc = await db.collection('dailycounters').find({ restaurantId: rid }).sort({ date: -1 }).toArray();
const dayKeys = new Set(Object.keys(dayMax));
console.log('Counters now:', dc.map((d) => `${d.date}=${d.counter}`).join(', '));
console.log('Orphan counters to drop:', dc.filter((d) => !dayKeys.has(d.date)).map((d) => d.date).join(', ') || '(none)');

if (!APPLY) { console.log('\n(dry-run — pass --apply to write)'); await conn.close(); process.exit(0); }

// Apply: renumber orders, fix counters, drop orphans.
const bulk = updates.filter((u) => u.oldToken !== u.token)
  .map((u) => ({ updateOne: { filter: { _id: u.orderId }, update: { $set: { tokenNumber: u.token } } } }));
if (bulk.length) await db.collection('orders').bulkWrite(bulk, { ordered: false });
for (const [dayKey, max] of Object.entries(dayMax)) {
  await db.collection('dailycounters').updateOne({ restaurantId: rid, date: dayKey }, { $set: { counter: max } }, { upsert: true });
}
await db.collection('dailycounters').deleteMany({ restaurantId: rid, date: { $nin: Object.keys(dayMax) } });
console.log(`\nApplied: ${bulk.length} orders renumbered, ${Object.keys(dayMax).length} counters set, orphans dropped.`);
await conn.close();
