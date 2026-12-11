/**
 * Who may approve a REFUND when voiding an item on an already-settled (paid)
 * order — `settings.refundApproval.allowedRoles` (BUG-004).
 *
 * A plain void (e.g. a goodwill comp, no money-back claim) needs only the
 * existing password re-auth and is unaffected by this setting. This gate is
 * specifically for the stricter "customer gets money back" path.
 *
 * Read live by order.controller.js's voidOrderItem on every refund request,
 * NOT baked into the staff member's token, so a change here takes effect on
 * the very next tap: no logout, no re-login, no redeploy.
 *
 * Unset falls back to ['owner','manager'] — that default exists because a
 * refund is money leaving the till without a corresponding sale, so widening
 * it is a decision an outlet makes knowingly, per outlet, never a platform
 * default.
 *
 *   node src/scripts/set-refund-approval-roles.js "Jalaram"                       # show current
 *   node src/scripts/set-refund-approval-roles.js "Jalaram" owner,manager,cashier # dry run
 *   node src/scripts/set-refund-approval-roles.js "Jalaram" owner,manager,cashier --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const VALID_ROLES = ['owner', 'manager', 'supervisor', 'cashier', 'captain', 'accountant', 'kitchen'];

const [nameArg, rolesArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const APPLY = process.argv.includes('--apply');

if (!nameArg) {
  console.error('Usage: node src/scripts/set-refund-approval-roles.js "<restaurant name>" [roles,csv] [--apply]');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const Restaurant = (await import('../models/Restaurant.js')).default;

const matches = await Restaurant.find({ name: new RegExp(nameArg, 'i') })
  .select('name settings.refundApproval.allowedRoles').lean();

if (matches.length !== 1) {
  console.error(matches.length ? `Ambiguous — ${matches.length} outlets match "${nameArg}":` : `No outlet matches "${nameArg}".`);
  for (const m of matches) console.error(`  - ${m.name}`);
  await mongoose.disconnect();
  process.exit(1);
}

const r = matches[0];
const current = r.settings?.refundApproval?.allowedRoles;
console.log(`${r.name}`);
console.log(`  refundApproval.allowedRoles : ${current?.length ? current.join(', ') : '(unset → falls back to owner, manager)'}`);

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
  console.error('\nRefusing to write a list without "owner" — that would lock the owner out of approving their own refunds.');
  await mongoose.disconnect();
  process.exit(1);
}

console.log(`\n  → ${roles.join(', ')}`);
const widened = roles.filter((x) => !['owner', 'manager'].includes(x));
if (widened.length) {
  console.log(`\n  NOTE: this lets ${widened.join(', ')} approve money leaving the till on an already-settled bill.`);
}

if (!APPLY) {
  console.log('\nNothing written. Re-run with --apply to make the change.');
  await mongoose.disconnect();
  process.exit(0);
}

// Written through the model so the value is schema-validated. Verified below by
// reading it back exactly the way voidOrderItem reads it.
await Restaurant.updateOne({ _id: r._id }, { $set: { 'settings.refundApproval.allowedRoles': roles } });

const after = await Restaurant.findById(r._id).select('settings.refundApproval.allowedRoles').lean();
const saved = after?.settings?.refundApproval?.allowedRoles;
console.log(`\nVerified (read back the way voidOrderItem reads it): ${saved?.length ? saved.join(', ') : '(unset)'}`);
console.log(saved?.join(',') === roles.join(',') ? 'Applied. Takes effect on the next refund request — no logout needed.' : '*** MISMATCH — not saved as intended ***');

await mongoose.disconnect();
