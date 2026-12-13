// Clone ONE store (Sip & Kush) from prod (MONGODB_URI) into the isolated dev DB
// (MONGODB_URI_DEV = restrobomb_test). Reads prod, writes ONLY to the test DB.
// Idempotent: clears that store's docs in the test DB first, then re-copies.
// Run:  cd server && node clone-sipkush-to-testdb.mjs
import 'dotenv/config';
import mongoose from 'mongoose';

//
const RID = '69a9a9afd8c7faa0e4f76bf3'; // Sip & Kush
const SRC = process.env.MONGODB_URI;
const DST = process.env.MONGODB_URI_DEV;
// 1
if (!SRC || !DST) { console.error('Missing MONGODB_URI or MONGODB_URI_DEV'); process.exit(1); }
if (!/restrobomb_test/.test(DST)) { console.error('SAFETY: MONGODB_URI_DEV must target restrobomb_test'); process.exit(1); }
if (SRC === DST) { console.error('SAFETY: source and dest are identical'); process.exit(1); }

const src = await mongoose.createConnection(SRC).asPromise();
const dst = await mongoose.createConnection(DST).asPromise();
console.log(`Source: ${src.db.databaseName}  →  Dest: ${dst.db.databaseName}`);
if (dst.db.databaseName !== 'restrobomb_test') { console.error('SAFETY: dest DB is not restrobomb_test'); process.exit(1); }

const oid = new mongoose.Types.ObjectId(RID);
const ridMatch = { $or: [{ restaurantId: oid }, { restaurantId: RID }] };

const collections = (await src.db.listCollections().toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.'));
let totalCopied = 0;
const summary = [];

for (const name of collections) {
  const srcCol = src.db.collection(name);
  const dstCol = dst.db.collection(name);

  let filter;
  if (name === 'restaurants') filter = { _id: oid };
  else {
    // Only copy if this collection is restaurant-scoped (has a restaurantId field somewhere).
    const probe = await srcCol.findOne(ridMatch, { projection: { _id: 1 } });
    if (!probe) continue;
    filter = ridMatch;
  }

  const docs = await srcCol.find(filter).toArray();
  if (!docs.length) continue;

  // Idempotent: wipe this store's docs in the test collection, then insert fresh.
  await dstCol.deleteMany(name === 'restaurants' ? { _id: oid } : ridMatch);
  await dstCol.insertMany(docs, { ordered: false });
  totalCopied += docs.length;
  summary.push(`${name}: ${docs.length}`);
}

// Also copy the owner/staff users for this store (staff is restaurant-scoped; users may be too).
console.log('\nCopied collections:');
for (const s of summary.sort()) console.log(`  ${s}`);
console.log(`\nTotal docs copied: ${totalCopied}`);

// Sanity: the restaurant landed.
const check = await dst.db.collection('restaurants').findOne({ _id: oid }, { projection: { name: 1 } });
console.log(`\nDest now has restaurant: ${check?.name || 'MISSING'}`);

await src.close();
await dst.close();
console.log('Done.');
