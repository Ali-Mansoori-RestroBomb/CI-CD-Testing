/**
 * Who may ring an open item (typed name + typed price, no menu item behind it)
 * at one outlet — `settings.fastPos.openItemRoles`.
 *
 * Read live by order.controller.js on every open-item punch, NOT baked into the
 * staff member's token, so a change here takes effect on the very next tap: no
 * logout, no re-login, no redeploy. That is unusual — `role` and `modulePerms`
 * ARE signed into the JWT and do need a fresh login.
 *
 * Unset falls back to ['owner','manager']. That default exists because a
 * type-your-own-price field is how a POS gets robbed — ring ₹500 of food as
 * "Misc 50" and pocket the difference — so widening it is a decision an outlet
 * makes knowingly, per outlet, never a platform default.
 *
 *   node src/scripts/set-open-item-roles.js "Jalaram"                              # show current
 *   node src/scripts/set-open-item-roles.js "Jalaram" owner,manager,captain        # dry run
 *   node src/scripts/set-open-item-roles.js "Jalaram" owner,manager,captain --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const VALID_ROLES = ['owner', 'manager', 'supervisor', 'cashier', 'captain'];

const [nameArg, rolesArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const APPLY = process.argv.includes('--apply');

if (!nameArg) {
  console.error('Usage: node src/scripts/set-open-item-roles.js "<restaurant name>" [roles,csv] [--apply]');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const Restaurant = (await import('../models/Restaurant.js')).default;

const matches = await Restaurant.find({ name: new RegExp(nameArg, 'i') })
  .select('name settings.fastPos.openItemRoles flags.openItems').lean();

if (matches.length !== 1) {
  console.error(matches.length ? `Ambiguous — ${matches.length} outlets match "${nameArg}":` : `No outlet matches "${nameArg}".`);
  for (const m of matches) console.error(`  - ${m.name}`);
  await mongoose.disconnect();
  process.exit(1);
}

const r = matches[0];
const current = r.settings?.fastPos?.openItemRoles;
console.log(`${r.name}`);
console.log(`  flags.openItems : ${r.flags?.openItems === true ? 'on' : 'OFF — open items are disabled outlet-wide, roles are moot'}`);
console.log(`  openItemRoles   : ${current?.length ? current.join(', ') : '(unset → falls back to owner, manager)'}`);

if (!rolesArg) {
  console.log('\nNo roles given — nothing to change.');
  await mongoose.disconnect();
  process.exit(0);
}

const roles = [...new Set(rolesArg.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))];
const unknown = roles.filter((x) => !VALID_ROLES.includes(x));
if (unknown.length) {
  console.error(`\nUnknown role(s): ${unknown.join(', ')}. Valid: ${VALID_ROLES.join(', ')}`);
  await mongoose.disconnect();
  process.exit(1);
}
if (!roles.includes('owner')) {
  console.error('\nRefusing to write a list without "owner" — that would lock the owner out of their own till.');
  await mongoose.disconnect();
  process.exit(1);
}

console.log(`\n  → ${roles.join(', ')}`);
const widened = roles.filter((x) => !['owner', 'manager'].includes(x));
if (widened.length) {
  console.log(`\n  NOTE: this lets ${widened.join(', ')} type their own prices on a bill.`);
  console.log('  Open items are untracked by the menu, so they are the natural place for shrinkage.');
}

if (!APPLY) {
  console.log('\nNothing written. Re-run with --apply to make the change.');
  await mongoose.disconnect();
  process.exit(0);
}

// Written through the model so the value is schema-validated. Verified below by
// reading it back exactly the way the punch path does.
await Restaurant.updateOne({ _id: r._id }, { $set: { 'settings.fastPos.openItemRoles': roles } });

const after = await Restaurant.findById(r._id).select('settings.fastPos.openItemRoles').lean();
const saved = after?.settings?.fastPos?.openItemRoles;
console.log(`\nVerified (read back the way the punch path reads it): ${saved?.length ? saved.join(', ') : '(unset)'}`);
console.log(saved?.join(',') === roles.join(',') ? 'Applied. Takes effect on the next punch — no logout needed.' : '*** MISMATCH — not saved as intended ***');

await mongoose.disconnect();
