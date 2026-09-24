/**
 * Create (or refresh) a chain executive on a RestaurantGroup, from a preset.
 *
 * The presets in config/groupRoles.js are SEEDS copied at creation, not links —
 * so this is also how an existing member is brought back onto the current
 * preset after it gains a permission. `--apply` on someone who already exists
 * re-copies their grants and issues a new password.
 *
 * Prints the password ONCE and never stores it in plain text. Hand it over
 * directly and have the person change it at /group/me.
 *
 *   node src/scripts/create-group-executive.js --group "9 Teas" --role coo \
 *     --name "Asha Menon" --email asha@example.com [--phone 98XXXXXXXX]
 *   ... add --apply to commit. USE_DEV_DB=1 targets the test database.
 */
import 'dotenv/config';
import crypto from 'crypto';
import mongoose from 'mongoose';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { GROUP_ROLE_PRESETS, GROUP_ROLE_KEYS } from '../config/groupRoles.js';
import { hashPassword } from '../services/auth.service.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const arg = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };

const groupName = arg('group');
const role = arg('role');
const name = arg('name');
const email = (arg('email') || '').trim().toLowerCase();
const phone = arg('phone');

if (!groupName || !role || !name || !email) {
  console.error('Need --group, --role, --name and --email. See the docblock.');
  process.exit(1);
}
if (!GROUP_ROLE_KEYS.includes(role)) {
  console.error(`Unknown role "${role}". Presets: ${GROUP_ROLE_KEYS.join(', ')}`);
  process.exit(1);
}
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error(`"${email}" does not look like an email address.`);
  process.exit(1);
}

const useDev = process.env.USE_DEV_DB === '1';
await mongoose.connect(useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI);
const dbName = mongoose.connection.name;
console.log(`db: ${dbName}${useDev ? '  [DEV]' : '  [PRODUCTION]'}   mode: ${apply ? 'APPLY' : 'dry run'}\n`);

const group = await RestaurantGroup.findOne({ name: new RegExp(groupName, 'i') }).lean();
if (!group) { console.error(`No group matching "${groupName}".`); await mongoose.disconnect(); process.exit(1); }

const preset = GROUP_ROLE_PRESETS[role];
// Every branch in the chain, on the preset's branch role and tick list. A
// grant per branch is what `branches:enter` actually reads.
const branches = (group.branches || []).map((b) => ({
  restaurantId: b.restaurantId,
  role: preset.branchRole,
  permissions: [...preset.branchPermissions],
}));

console.log(`group:   ${group.name}  (${group.branches?.length || 0} branches)`);
console.log(`person:  ${name} <${email}>${phone ? ` · ${phone}` : ''}`);
console.log(`title:   ${preset.title}`);
console.log(`chain:   ${preset.permissions.join(', ')}`);
console.log(`branch:  role=${preset.branchRole}  perms=${preset.branchPermissions.join(', ') || '(unrestricted)'}`);

// An email is a login identity and is unique across chain members, so a
// collision means this person already exists — refresh rather than fail.
const existing = await GroupMember.findOne({ email });
if (existing && String(existing.groupId) !== String(group._id)) {
  console.error(`\n${email} already belongs to a DIFFERENT group. Refusing.`);
  await mongoose.disconnect();
  process.exit(1);
}

const password = `${crypto.randomBytes(9).toString('base64url')}!9T`;

if (!apply) {
  console.log(`\n${existing ? 'Would REFRESH the existing member.' : 'Would create the member.'} Re-run with --apply.`);
  await mongoose.disconnect();
  process.exit(0);
}

const passwordHash = await hashPassword(password);
if (existing) {
  existing.name = name;
  existing.title = preset.title;
  if (phone) existing.phone = phone;
  existing.permissions = [...preset.permissions];
  existing.branches = branches;
  existing.isActive = true;
  existing.passwordHash = passwordHash;
  await existing.save();
  console.log(`\nrefreshed ${existing._id}`);
} else {
  const doc = await GroupMember.create({
    groupId: group._id, name, title: preset.title, email,
    ...(phone ? { phone } : {}),
    passwordHash, permissions: [...preset.permissions], branches, isActive: true,
  });
  console.log(`\ncreated ${doc._id}`);
}

console.log('\n─────────────────────────────────────────────');
console.log(`  sign in at /group/login`);
console.log(`  ${email}`);
console.log(`  ${password}`);
console.log('─────────────────────────────────────────────');
console.log('Shown once. Hand it over directly; have them change it at /group/me.');
await mongoose.disconnect();
