// Re-sequence daily Order # on PROD for ONE allowlisted store. Backup before write,
// dry-run by default. Usage:  node resequence-PROD.mjs <slug> [--apply]
import 'dotenv/config';
import fs from 'fs';
import mongoose from 'mongoose';
import { businessDayOffsetMinutes } from './src/utils/operatingHours.js';
import { businessDayKey } from './src/utils/analyticsPeriod.js';

const ALLOW = new Set(['sk', 'kebabji', 'k-town', '9teas', 'mysteryeatery']);
const SLUG = process.argv[2];
const APPLY = process.argv.includes('--apply');
if (!ALLOW.has(SLUG)) { console.error(`SAFETY: slug "${SLUG}" not in allowlist ${[...ALLOW].join(', ')}`); process.exit(1); }

const conn = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();
const db = conn.db;
const r = await db.collection('restaurants').findOne({ slug: SLUG });
if (!r) { console.error(`slug ${SLUG} not found`); process.exit(1); }
const rid = r._id;
const tz = r.settings?.timezone || 'Asia/Kolkata';
const offset = businessDayOffsetMinutes(r);
const explicit = r.settings?.businessDayStart;
console.log(`[${db.databaseName}] ${r.name} [${rid}]  bizStart=${explicit || '(none→derived)'} offset=${offset}min  ${APPLY ? 'APPLY' : 'DRY-RUN'}`);

const orders = await db.collection('orders').find({ restaurantId: rid })
  .project({ _id: 1, sessionId: 1, createdAt: 1, tokenNumber: 1 }).sort({ createdAt: 1 }).toArray();

const bills = new Map();
for (const o of orders) {
  const key = o.sessionId ? `s:${o.sessionId}` : `o:${o._id}`;
  let b = bills.get(key);
  if (!b) { b = { earliest: o.createdAt || new Date(0), orders: [] }; bills.set(key, b); }
  b.orders.push(o);
  if ((o.createdAt || new Date(0)) < b.earliest) b.earliest = o.createdAt || new Date(0);
}
const billList = [...bills.values()].sort((a, b) => new Date(a.earliest) - new Date(b.earliest));
const perDay = {}; const dayMax = {}; const updates = [];
for (const b of billList) {
  const dayKey = businessDayKey(b.earliest, tz, offset);
  const next = (perDay[dayKey] || 0) + 1; perDay[dayKey] = next; dayMax[dayKey] = next;
  for (const o of b.orders) updates.push({ orderId: o._id, token: next, oldToken: o.tokenNumber });
}
const changing = updates.filter((u) => u.oldToken !== u.token);
console.log(`  Bills: ${billList.length}  Orders: ${orders.length}  Token changes: ${changing.length}`);
console.log('  New per-day max (last 6):', Object.entries(dayMax).sort().slice(-6).map(([k, v]) => `${k}=${v}`).join(', '));
const dcBefore = await db.collection('dailycounters').find({ restaurantId: rid }).sort({ date: -1 }).toArray();
console.log('  Counters now (last 6):', dcBefore.slice(0, 6).map((d) => `${d.date}=${d.counter}`).join(', '));

if (!APPLY) { console.log('  (dry-run)'); await conn.close(); process.exit(0); }

const backup = {
  at: new Date().toISOString(), slug: SLUG, restaurantId: String(rid), name: r.name,
  orders: orders.map((o) => ({ _id: String(o._id), tokenNumber: o.tokenNumber })),
  dailycounters: dcBefore.map((d) => ({ _id: String(d._id), date: d.date, counter: d.counter })),
};
const backupFile = `token-backup-${SLUG}.json`;
fs.writeFileSync(backupFile, JSON.stringify(backup, null, 2));
console.log(`  Backup: ${backupFile} (${backup.orders.length} orders, ${backup.dailycounters.length} counters)`);

const bulk = changing.map((u) => ({ updateOne: { filter: { _id: u.orderId }, update: { $set: { tokenNumber: u.token } } } }));
if (bulk.length) await db.collection('orders').bulkWrite(bulk, { ordered: false });
for (const [dayKey, max] of Object.entries(dayMax)) {
  await db.collection('dailycounters').updateOne({ restaurantId: rid, date: dayKey }, { $set: { counter: max } }, { upsert: true });
}
await db.collection('dailycounters').deleteMany({ restaurantId: rid, date: { $nin: Object.keys(dayMax) } });
console.log(`  Applied: ${bulk.length} orders renumbered, ${Object.keys(dayMax).length} counters set.`);
await conn.close();
