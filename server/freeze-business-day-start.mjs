// One-time freeze: for every store, stamp settings.businessDayStart = its CURRENT
// effective business-day boundary, so removing the implicit "derive from hours"
// fallback changes nothing. Only touches stores whose boundary would otherwise shift.
//
// Target: dev DB (restrobomb_test) by default; pass --prod for production.
// Dry-run by default; pass --apply to write.
// Usage:  node freeze-business-day-start.mjs [--prod] [--apply]
import 'dotenv/config';
import mongoose from 'mongoose';
import { parseTimeToMinutes } from './src/utils/serviceSlots.js';
import { deriveBusinessDayOffsetFromHours } from './src/utils/operatingHours.js';

const PROD = process.argv.includes('--prod');
const APPLY = process.argv.includes('--apply');
const URI = PROD ? process.env.MONGODB_URI : process.env.MONGODB_URI_DEV;
if (!URI) { console.error('Missing target URI'); process.exit(1); }

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
// OLD logic (what the app currently does): explicit-nonzero → derive → 0.
const oldOffset = (r) => {
  const e = parseTimeToMinutes(r?.settings?.businessDayStart);
  if (e != null && e !== 0) return e;
  const d = deriveBusinessDayOffsetFromHours(r);
  return d != null ? d : 0;
};
// NEW logic (deterministic): explicit or 0.
const newOffset = (r) => { const e = parseTimeToMinutes(r?.settings?.businessDayStart); return e != null ? e : 0; };

const conn = await mongoose.createConnection(URI).asPromise();
const db = conn.db;
console.log(`DB: ${db.databaseName}  ${APPLY ? 'APPLY' : 'DRY-RUN'}`);

const stores = await db.collection('restaurants').find({}).project({ name: 1, slug: 1, 'settings.businessDayStart': 1, 'settings.operatingHours': 1 }).toArray();
const toStamp = [];
for (const r of stores) {
  const oldO = oldOffset(r);
  const newO = newOffset(r);
  if (oldO !== newO) toStamp.push({ slug: r.slug, name: r.name, was: r.settings?.businessDayStart || '(unset)', stamp: hhmm(oldO) });
}
console.log(`\n${stores.length} stores; ${toStamp.length} need an explicit businessDayStart stamped (boundary would otherwise shift):`);
for (const s of toStamp) console.log(`  ${s.name.padEnd(22)} ${String(s.was).padEnd(10)} → ${s.stamp}`);
if (!toStamp.length) console.log('  (none — all stores already deterministic)');

if (!APPLY) { console.log('\n(dry-run — pass --apply to write)'); await conn.close(); process.exit(0); }
for (const s of toStamp) {
  await db.collection('restaurants').updateOne({ slug: s.slug }, { $set: { 'settings.businessDayStart': s.stamp } });
}
console.log(`\nApplied: ${toStamp.length} stores stamped.`);
await conn.close();
