import mongoose from 'mongoose';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import Session from '../models/Session.js';
import Staff, { normalizeStaffPhone } from '../models/Staff.js';
import { createOwnerRow } from '../services/groupOwner.service.js';

/**
 * One-time migration for chain multi-owner (spec 2026-10-04 §7). Idempotent.
 *
 * For every chain: if it has no owner row yet, copy the legacy embedded
 * RestaurantGroup.owner into one (password hash copied as-is, so the old
 * password keeps working). Then — for EVERY chain, migrated or not — revoke the
 * sessions keyed on the group's own _id: those are pre-deploy owner tokens,
 * which carry no chainTier and must not linger. Finally drop the legacy unique
 * index on owner.email (nothing writes that field any more, and a unique index
 * on a missing field collides on the second ownerless chain).
 *
 * Run once, from a single process, right after deploy:
 *   cd server && node src/scripts/migrate-group-owners.js
 * Read-only health check afterwards (exit 1 if any active chain has no active owner):
 *   cd server && node src/scripts/migrate-group-owners.js --check
 */

async function revokeGroupKeyedSessions(groupId) {
  const r = await Session.updateMany({ userId: groupId, isRevoked: false }, { $set: { isRevoked: true, revokedAt: new Date() } });
  return r.modifiedCount || 0;
}

export async function migrateOneGroup(g) {
  const base = { groupId: String(g._id), name: g.name };
  let status;
  let reason;
  if (await GroupMember.exists({ groupId: g._id, isOwner: true })) {
    status = 'exists';
  } else if (!g.owner?.email || !g.owner?.passwordHash) {
    status = 'no_owner';
  } else {
    const email = String(g.owner.email).trim().toLowerCase();
    let phone = g.owner.phone ? normalizeStaffPhone(g.owner.phone) || undefined : undefined;
    if (await GroupMember.exists({ email })) {
      status = 'collision';
      reason = 'email';
    } else {
      if (phone && ((await GroupMember.exists({ phone })) || (await Staff.exists({ phone })))) phone = undefined;
      await createOwnerRow({
        groupId: g._id, name: g.owner.name, email, phone, passwordHash: g.owner.passwordHash,
        createdBy: g.createdBy || null, lastLoginAt: g.ownerLastLoginAt,
      });
      status = phone || !g.owner.phone ? 'created' : 'created_without_phone';
    }
  }
  const sessionsRevoked = await revokeGroupKeyedSessions(g._id);
  return { ...base, status, ...(reason ? { reason } : {}), sessionsRevoked };
}

export async function dropLegacyOwnerEmailIndex() {
  let indexes;
  try { indexes = await RestaurantGroup.collection.indexes(); } catch { return false; }
  const legacy = indexes.find((i) => i.key && i.key['owner.email'] === 1);
  if (!legacy) return false;
  await RestaurantGroup.collection.dropIndex(legacy.name);
  return true;
}

export async function runMigration() {
  const results = [];
  // Raw driver read: the schema no longer requires the legacy owner, and this
  // must see exactly what is stored.
  for await (const g of RestaurantGroup.collection.find({})) {
    results.push(await migrateOneGroup(g));
  }
  const indexDropped = await dropLegacyOwnerEmailIndex();
  return { results, indexDropped };
}

export async function findGroupsWithoutActiveOwner() {
  const groups = await RestaurantGroup.find({ isActive: { $ne: false } }).select('name').lean();
  const missing = [];
  for (const g of groups) {
    if (!(await GroupMember.exists({ groupId: g._id, isOwner: true, isActive: true }))) {
      missing.push({ groupId: String(g._id), name: g.name });
    }
  }
  return missing;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);
  if (process.argv.includes('--check')) {
    const missing = await findGroupsWithoutActiveOwner();
    if (missing.length) console.error('Active chains with NO active owner (they cannot sign in):', JSON.stringify(missing, null, 2));
    else console.log('Every active chain has an active owner.');
    await mongoose.disconnect();
    process.exit(missing.length ? 1 : 0);
  }
  const { results, indexDropped } = await runMigration();
  for (const r of results) console.log(`${r.status.padEnd(22)} ${r.groupId} ${r.name}${r.reason ? ` (${r.reason} already used)` : ''} — ${r.sessionsRevoked} old sessions revoked`);
  console.log(`Legacy owner.email index dropped: ${indexDropped}`);
  const skipped = results.filter((r) => r.status === 'collision' || r.status === 'no_owner');
  if (skipped.length) console.error(`\n${skipped.length} chain(s) need a superadmin to add an owner: Groups → detail → Owners.`);
  await mongoose.disconnect();
}
