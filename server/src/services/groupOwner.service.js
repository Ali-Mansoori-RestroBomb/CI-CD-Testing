import GroupMember from '../models/GroupMember.js';

/**
 * Chain owners (spec 2026-10-04). An owner is a GroupMember with isOwner: true.
 * This file is the ONLY place that creates one — superadmin routes, createGroup,
 * the migration and the seed scripts all come through createOwnerRow.
 */
export const OWNER_PRIVATE_FIELDS = '-passwordHash -otpCode -otpExpiresAt -otpAttempts -otpLockedUntil';

export const ownerLabel = (o) => `${o.name || o.email || o.phone || 'Owner'}${o.title ? ` (${o.title})` : ''}`;

export async function createOwnerRow({ groupId, name, email, phone, title, passwordHash, createdBy = null, lastLoginAt }) {
  return GroupMember.create({
    groupId,
    name,
    email: email || undefined,
    phone: phone || undefined,
    title: title || 'Owner',
    passwordHash,
    isOwner: true,
    // Owners bypass the tick layer and enter branches through the group's own
    // links, so neither list means anything for them. Stored empty, not absent.
    permissions: [],
    branches: [],
    createdBy,
    ...(lastLoginAt ? { lastLoginAt } : {}),
  });
}

export function listOwners(groupId) {
  return GroupMember.find({ groupId, isOwner: true })
    .select(OWNER_PRIVATE_FIELDS).sort({ createdAt: 1, _id: 1 }).lean();
}

export function countActiveOwners(groupId) {
  return GroupMember.countDocuments({ groupId, isOwner: true, isActive: true });
}
