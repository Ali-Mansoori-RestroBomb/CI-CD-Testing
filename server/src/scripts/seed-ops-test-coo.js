/**
 * Seed a COO on the "Sip & Kush Test Chain" so the chain half of Operations
 * can actually be exercised — the chain had a CFO and a CMO, neither of which
 * holds `operations`.
 *
 * TEST DB ONLY. Refuses to run without USE_DEV_DB=1 and re-checks the database
 * name after connecting, because the bare MONGODB_URI in this .env points at
 * PRODUCTION and a rollout script that can touch it by accident is a hazard
 * regardless of how carefully it is invoked.
 *
 *   USE_DEV_DB=1 node src/scripts/seed-ops-test-coo.js            # dry run
 *   USE_DEV_DB=1 node src/scripts/seed-ops-test-coo.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { GROUP_ROLE_PRESETS } from '../config/groupRoles.js';

const apply = process.argv.includes('--apply');
const GROUP_NAME = /Sip & Kush Test Chain/;
const EMAIL = 'coo-optest@test.local';
const PASSWORD = 'OpsTest12345!';

if (process.env.USE_DEV_DB !== '1') {
  console.error('Refusing to run without USE_DEV_DB=1 — the bare MONGODB_URI is PRODUCTION.');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI_DEV);
const dbName = mongoose.connection.name;
if (dbName !== 'restrobomb_test') {
  console.error(`Refusing: connected to "${dbName}", expected restrobomb_test.`);
  await mongoose.disconnect();
  process.exit(1);
}
console.log(`db: ${dbName}   mode: ${apply ? 'APPLY' : 'dry run'}`);

const group = await RestaurantGroup.findOne({ name: GROUP_NAME }).lean();
if (!group) { console.error('Group not found.'); await mongoose.disconnect(); process.exit(1); }

const preset = GROUP_ROLE_PRESETS.coo;
// Every branch in the chain, on the preset's branch role and tick list — which
// now includes `ops`. That inclusion is the fix being exercised: before it, a
// COO got 403 on every /ops/* route inside a branch.
const branches = (group.branches || []).map((b) => ({
  restaurantId: b.restaurantId,
  role: preset.branchRole,
  permissions: [...preset.branchPermissions],
}));

console.log(`group:  ${group.name}`);
console.log(`chain:  ${preset.permissions.join(', ')}`);
console.log(`branch: role=${preset.branchRole} perms=${preset.branchPermissions.join(', ')}`);
console.log(`across ${branches.length} branch(es)`);

const existing = await GroupMember.findOne({ email: EMAIL });
if (existing) {
  console.log(`\nAlready exists (${existing._id}). Refreshing its grants to the current preset.`);
  if (apply) {
    existing.permissions = [...preset.permissions];
    existing.branches = branches;
    existing.isActive = true;
    existing.passwordHash = await bcrypt.hash(PASSWORD, 10);
    await existing.save();
    console.log('updated.');
  }
} else if (apply) {
  const doc = await GroupMember.create({
    groupId: group._id,
    name: 'Ops Test COO',
    title: preset.title,
    email: EMAIL,
    passwordHash: await bcrypt.hash(PASSWORD, 10),
    permissions: [...preset.permissions],
    branches,
    isActive: true,
  });
  console.log(`\ncreated ${doc._id}`);
} else {
  console.log('\nWould create the member. Re-run with --apply.');
}

console.log(`\nsign in at /group/login  ->  ${EMAIL} / ${PASSWORD}`);
await mongoose.disconnect();
