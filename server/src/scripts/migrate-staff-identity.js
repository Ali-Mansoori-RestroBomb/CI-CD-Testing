/**
 * One live staff account per email address, platform-wide.
 *
 * Until now the unique index was {restaurantId, email}, so the same person could
 * hold accounts at two branches — and sign-in could only ever reach one of them.
 * Moving branches is a transfer now, not a second account.
 *
 * The new index is PARTIAL, on active staff only: a deactivated account is a
 * record rather than a login, and must not block its address being reused.
 *
 * Three things have to happen before it will build, and this does them in order:
 *   1. backfill isActive:true on rows that predate the field, or they sit
 *      outside the filter and go unprotected
 *   2. clear duplicate ACTIVE accounts — test fixtures are deleted, real people
 *      are deactivated (never deleted; their history points at them)
 *   3. drop the old {restaurantId, email} compound unique index — with email
 *      now optional, two phone-only members at one restaurant both index as
 *      (rid, null) and the second write is rejected
 *   4. build the new partial indexes
 *
 * Dry run by default. Nothing is written without --apply.
 *
 *   node src/scripts/migrate-staff-identity.js            # report only
 *   node src/scripts/migrate-staff-identity.js --apply
 *   USE_DEV_DB=1 node src/scripts/migrate-staff-identity.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const APPLY = process.argv.includes('--apply');
const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
if (!uri) {
  console.error('No MongoDB URI. Set MONGODB_URI (or MONGODB_URI_DEV with USE_DEV_DB=1).');
  process.exit(1);
}

/**
 * Duplicates this script may clear on its own.
 *
 * Anything NOT listed here is reported and left alone — a duplicate between two
 * real stores is a decision about a real person, not something a migration
 * should make silently.
 */
const DELETE_EMAIL_PATTERNS = [
  /^auth-(cashier|kitchen|manager)@test\.com$/i,   // fixtures from an old auth suite
  /^e2e-manager@test\.com$/i,                      // Playwright leftovers
];
/** email → the restaurant NAME that keeps it; every other live row is deactivated. */
const KEEP_AT = {
  'rahul@restrobomb.com': 'Bestie Toastie',
};

const log = (...a) => console.log(...a);
const plan = (...a) => console.log(APPLY ? ' APPLY ' : '  DRY  ', ...a);

await mongoose.connect(uri);
const db = mongoose.connection;
log(`\nDatabase: ${db.name}   mode: ${APPLY ? 'APPLY (writes)' : 'DRY RUN (no writes)'}\n`);

const Staff = db.collection('staffs');
const Restaurant = db.collection('restaurants');
const nameOf = async (rid) => (await Restaurant.findOne({ _id: rid }, { projection: { name: 1 } }))?.name || String(rid);

// ── 1. Backfill isActive ────────────────────────────────────────────────────
const missing = await Staff.countDocuments({ isActive: { $exists: false } });
if (missing) {
  plan(`backfill isActive:true on ${missing} row(s) predating the field`);
  if (APPLY) await Staff.updateMany({ isActive: { $exists: false } }, { $set: { isActive: true } });
} else {
  log('  ok    every row already has isActive');
}

// ── 2. Resolve duplicate ACTIVE accounts ────────────────────────────────────
const dupes = await Staff.aggregate([
  { $match: { isActive: { $ne: false } } },
  { $group: { _id: '$email', n: { $sum: 1 }, ids: { $push: '$_id' }, rids: { $push: '$restaurantId' } } },
  { $match: { n: { $gt: 1 } } },
  { $sort: { _id: 1 } },
]).toArray();

log(`\n${dupes.length} email(s) with more than one live account:\n`);
let unresolved = 0;
for (const d of dupes) {
  const where = [];
  for (const rid of d.rids) where.push(await nameOf(rid));
  log(`  ${d._id}  x${d.n}  ->  ${where.join('  |  ')}`);

  if (DELETE_EMAIL_PATTERNS.some((rx) => rx.test(d._id))) {
    plan(`  delete all ${d.n} rows (test fixture)`);
    if (APPLY) await Staff.deleteMany({ _id: { $in: d.ids } });
    continue;
  }

  const keepName = KEEP_AT[d._id];
  if (keepName) {
    const keepIdx = where.findIndex((n) => n === keepName);
    if (keepIdx === -1) {
      log(`  !! "${keepName}" is not among those branches — left alone, decide by hand`);
      unresolved++;
      continue;
    }
    const drop = d.ids.filter((_, i) => i !== keepIdx);
    plan(`  keep at ${keepName}; deactivate ${drop.length} other account(s)`);
    if (APPLY) {
      await Staff.updateMany(
        { _id: { $in: drop } },
        { $set: { isActive: false, deactivatedAt: new Date() } }
      );
      // Their token outlives the account otherwise.
      await db.collection('sessions').updateMany(
        { userId: { $in: drop }, userModel: 'Staff', isRevoked: false },
        { $set: { isRevoked: true, revokedAt: new Date() } }
      );
    }
    continue;
  }

  log('  !! not recognised — left alone. Resolve by hand, then re-run.');
  unresolved++;
}

// ── 3. Drop the superseded compound index ───────────────────────────────────
const before = await Staff.indexes();
const COMPOUND = 'restaurantId_1_email_1';
if (before.some((i) => i.name === COMPOUND)) {
  plan(`\ndrop index "${COMPOUND}" (breaks phone-only staff: two nulls at one restaurant collide)`);
  if (APPLY) await Staff.dropIndex(COMPOUND);
} else {
  log(`\n  ok    "${COMPOUND}" already gone`);
}

// ── 4. Build the partial unique indexes ─────────────────────────────────────
const WANTED = [
  ['email_unique_active', { email: 1 }, { isActive: true, email: { $type: 'string' } }],
  ['phone_unique_active', { phone: 1 }, { isActive: true, phone: { $type: 'string' } }],
];
for (const [name, key, filter] of WANTED) {
  if ((await Staff.indexes()).some((i) => i.name === name)) {
    log(`  ok    index "${name}" already exists`);
    continue;
  }
  if (unresolved) {
    log(`  SKIP  ${unresolved} duplicate(s) unresolved — "${name}" not built. Fix them and re-run.`);
    continue;
  }
  plan(`create partial unique index "${name}" on ${JSON.stringify(key)}`);
  if (APPLY) {
    await Staff.createIndex(key, { unique: true, partialFilterExpression: filter, name });
    log(`        built.`);
  }
}

if (!APPLY) log('\nNothing was written. Re-run with --apply to perform the above.');
await mongoose.disconnect();
