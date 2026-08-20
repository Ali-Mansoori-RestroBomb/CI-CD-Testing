/**
 * Jalaram Kathiyawadi — add Captains 10, 11 and 12.
 *
 * The outlet already runs Captains 1-9, seeded by seed-jk-new-menu.js. This
 * continues that series with the SAME convention, so the new three are
 * indistinguishable from the existing nine:
 *
 *   name      Captain N
 *   email     jk.captainN@restrobomb.com
 *   password  captainN@2026
 *   role      captain · isActive · createdBy the restaurant
 *
 * No phone, no `permissions`, no `customRoleId` — exactly like Captains 1-9,
 * which take the captain role's default access.
 *
 * Idempotent: an email that already exists is skipped, never overwritten. That
 * matters more than usual here — re-hashing a password would silently lock out
 * a captain already carrying a handset.
 *
 * Refuses to run if Captains 1-9 are not all present, because that would mean
 * this is not the store this script was written against.
 *
 * SECURITY, stated plainly: `captainN@2026` is a guessable password and this file
 * puts it in source. That is deliberate only in the sense that it matches the nine
 * captains already live — the convention itself is weak, and it is already public
 * in seed-jk-new-menu.js on origin/main, so every JK captain password is derivable
 * by anyone with repo access. Rotating all twelve is the only thing that actually
 * fixes it; changing this file does not. Passwords are no longer echoed by default
 * (see --show-passwords) so a piped run or a shared screenshot does not leak them.
 *
 *   node src/scripts/add-jk-captains-10-12.js                    # DRY RUN
 *   node src/scripts/add-jk-captains-10-12.js --apply            # write to production
 *   node src/scripts/add-jk-captains-10-12.js --show-passwords   # echo plaintext (avoid)
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');
/** Echo plaintext passwords. Off by default so a piped run or a screenshot does
 *  not leak twelve working logins; the convention is in the header regardless. */
const SHOW_PW = process.argv.includes('--show-passwords');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;

/** Same shape seed-jk-new-menu.js used for Captains 1-9. */
const NEW = [10, 11, 12].map((n) => ({
  role: 'captain',
  n,
  name: `Captain ${n}`,
  email: `jk.captain${n}@restrobomb.com`,
  password: `captain${n}@2026`,
}));

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r) throw new Error(`Restaurant ${RID} not found`);
  if (!EXPECTED_NAME.test(r.name || '')) {
    throw new Error(`${RID} is "${r.name?.trim()}", not Jalaram Kathiyawadi — refusing.`);
  }
  console.log(`outlet: ${r.name.trim()} (${r._id})`);

  const captains = await Staff.find({ restaurantId: RID, role: 'captain' }).sort({ email: 1 }).lean();
  console.log(`captains today: ${captains.length}\n`);

  // The series must actually be 1-9, or this is not the store we think it is.
  const have = new Set(captains.map((c) => c.email));
  const missing = [1, 2, 3, 4, 5, 6, 7, 8, 9]
    .map((n) => `jk.captain${n}@restrobomb.com`)
    .filter((e) => !have.has(e));
  if (missing.length) {
    throw new Error(
      `Captains 1-9 are not all present — missing: ${missing.join(', ')}\n`
      + '  Re-check before running — refusing rather than guessing.',
    );
  }

  console.log('━━ adding ━━');
  let added = 0;
  for (const s of NEW) {
    // Email is unique platform-wide, so check globally, not per restaurant —
    // a collision with another store would throw on create.
    const existing = await Staff.findOne({ email: s.email }).lean();
    if (existing) {
      const where = String(existing.restaurantId) === RID ? 'this outlet' : `ANOTHER outlet (${existing.restaurantId})`;
      console.log(`  SKIP  ${s.email} — already exists on ${where}`);
      continue;
    }
    if (APPLY) {
      await Staff.create({
        restaurantId: RID,
        email: s.email,
        name: s.name,
        role: s.role,
        passwordHash: await hashPassword(s.password),
        isActive: true,
        createdBy: RID,
        createdByModel: 'Restaurant',
      });
    }
    added++;
    console.log(`  ${APPLY ? '✓' : 'WOULD'}  ${s.name.padEnd(11)} ${s.email.padEnd(32)} ${SHOW_PW ? s.password : '<per the convention above>'}`);
  }

  const after = await Staff.countDocuments({ restaurantId: RID, role: 'captain' });
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  captains ${captains.length} → ${APPLY ? after : captains.length + added}${APPLY ? '' : ' (projected)'}`);
  console.log('  Existing captains untouched — no password was re-hashed.');
  if (!SHOW_PW) console.log('  Passwords withheld — pass --show-passwords if you must print them.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
