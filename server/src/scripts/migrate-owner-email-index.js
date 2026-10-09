// One-shot, idempotent. Replaces the field-level unique index on owner.email
// with a partial one so stores without an email can coexist (2026-10-02
// instant onboarding). Run once on deploy BEFORE any quick-create:
//   cd server && node src/scripts/migrate-owner-email-index.js
import 'dotenv/config';
import mongoose from 'mongoose';

const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI not set'); process.exit(1); }
await mongoose.connect(uri);
const coll = mongoose.connection.collection('restaurants');
const indexes = await coll.indexes();
const old = indexes.find((i) => i.key?.['owner.email'] === 1 && !i.partialFilterExpression);
if (old) {
  await coll.dropIndex(old.name);
  console.log(`dropped ${old.name}`);
}
// A partial index under another name (e.g. Mongoose's default 'owner.email_1'
// from a syncIndexes run) would make the named schema index fail with code 85.
const NAME = 'owner.email_partial_unique';
const misnamed = indexes.find((i) => i.key?.['owner.email'] === 1 && i.partialFilterExpression && i.name !== NAME);
if (misnamed) {
  await coll.dropIndex(misnamed.name);
  console.log(`dropped misnamed ${misnamed.name}`);
}
const hasPartial = indexes.some((i) => i.key?.['owner.email'] === 1 && i.partialFilterExpression && i.name === NAME);
if (!hasPartial) {
  await coll.createIndex(
    { 'owner.email': 1 },
    { unique: true, partialFilterExpression: { 'owner.email': { $type: 'string' } }, name: 'owner.email_partial_unique' }
  );
  console.log('created owner.email_partial_unique');
}
console.log('done');
await mongoose.disconnect();
