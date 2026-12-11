/**
 * Re-date the Tastytales trial to run from when they ACTUALLY started.
 *
 *   node retrial-tastytales.mjs            # DRY RUN
 *   node retrial-tastytales.mjs --apply    # write
 *
 * The 30-day clock started at creation (9 Oct 17:02 IST) and ran out today at
 * 17:02 while they were trading, but their first real order was 4 Nov — 26 of
 * the 30 days were burned before they opened it. New window: 3 Nov 2026 ->
 * 3 Dec 2026, end of day IST (the convention extend-plan-expiry.js uses, so
 * they trade all of 3 Dec and stop at midnight into the 4th).
 *
 * Writes BOTH trial fields, which do different jobs (see the trial-shape notes):
 *   plan.currentPeriodEndsAt — the ONLY field that gates access
 *   plan.trialEndsAt         — what makes it a TRIAL to the platform: the
 *                              superadmin Trials list and alertCron's 3-day
 *                              `trial_expiring` warning both read this, and both
 *                              only fire while plan.isActive === false (it is).
 * Setting only the first would restore access but leave the platform thinking
 * the trial ended today — no 3-day warning before 3 Dec.
 *
 * Also stamps plan.activatedAt = the real start, which was unset.
 * Deliberately NOT touched: tier, isActive (false is correct for a live trial),
 * tableLimitOverride (15 — it is what beats the 2-table trial cap), trialTableLimit.
 *
 * Raw mongodb driver on purpose: source files in the local checkouts are
 * zero-filled, so importing the Mongoose models fails on a transitive import.
 */
import 'dotenv/config';
import { MongoClient, ObjectId } from 'mongodb';

const APPLY = process.argv.includes('--apply');
const RID = '6ac8d0be77f41465e11615e3';
const EXPECTED_SLUG = 'tastytales';
const START = new Date('2026-11-03T00:00:00.000+05:30');
const END   = new Date('2026-12-03T23:59:59.999+05:30');

const ist = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }) : 'unset');

const c = new MongoClient(process.env.MONGODB_URI);
await c.connect();
const db = c.db();
console.log(`\ndb: ${db.databaseName}`);
console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

const col = db.collection('restaurants');
const r = await col.findOne({ _id: new ObjectId(RID) }, { projection: { name:1, slug:1, plan:1 } });
if (!r) throw new Error(`restaurant ${RID} not found`);
if (r.slug !== EXPECTED_SLUG) throw new Error(`rid ${RID} is "${r.slug}", expected "${EXPECTED_SLUG}" — refusing`);
if (END <= new Date()) throw new Error(`${ist(END)} is already past — writing it would keep them locked out`);
// Extend-only: never claw back access someone already has.
if (r.plan?.currentPeriodEndsAt && new Date(r.plan.currentPeriodEndsAt) > END) {
  throw new Error(`current expiry ${ist(r.plan.currentPeriodEndsAt)} is already later than ${ist(END)} — refusing to shorten`);
}

console.log(`outlet: ${r.name.trim()}  (${RID}, ${r.slug})`);
console.log(`  trialEndsAt         : ${ist(r.plan?.trialEndsAt)}  ->  ${ist(END)}`);
console.log(`  currentPeriodEndsAt : ${ist(r.plan?.currentPeriodEndsAt)}  ->  ${ist(END)}`);
console.log(`  activatedAt         : ${ist(r.plan?.activatedAt)}  ->  ${ist(START)}`);
console.log(`  untouched           : tier=${r.plan?.tier} isActive=${r.plan?.isActive} tableLimitOverride=${r.plan?.tableLimitOverride}`);

if (APPLY) {
  const res = await col.updateOne({ _id: new ObjectId(RID) }, { $set: {
    'plan.currentPeriodEndsAt': END,
    'plan.trialEndsAt': END,
    'plan.activatedAt': START,
  }});
  if (res.modifiedCount !== 1) throw new Error(`expected to modify 1 doc, modified ${res.modifiedCount}`);
  const a = await col.findOne({ _id: new ObjectId(RID) }, { projection: { plan:1 } });
  const { isSubscriptionActive } = await import('./src/config/plans.js');
  console.log('\nverify:');
  console.log(`  currentPeriodEndsAt : ${ist(a.plan.currentPeriodEndsAt)} IST`);
  console.log(`  trialEndsAt         : ${ist(a.plan.trialEndsAt)} IST`);
  console.log(`  activatedAt         : ${ist(a.plan.activatedAt)} IST`);
  console.log(`  subscription        : ${isSubscriptionActive(a) ? '\x1b[32mACTIVE\x1b[0m' : '\x1b[31mSTILL EXPIRED\x1b[0m'}`);
  console.log(`  still a trial       : ${a.plan.isActive === false && a.plan.trialEndsAt ? 'yes (Trials list + 3-day warning will fire ~30 Nov)' : 'NO'}`);
  console.log(`  tableLimitOverride  : ${a.plan.tableLimitOverride} (beats the 2-table trial cap)`);
} else {
  console.log('\n--- DRY RUN. Re-run with --apply.');
}
await c.close();
