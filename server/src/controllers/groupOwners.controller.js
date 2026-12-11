import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { normalizeStaffPhone } from '../models/Staff.js';
import { hashPassword } from '../services/auth.service.js';
import { record } from '../services/chainAudit.service.js';
import {
  OWNER_PRIVATE_FIELDS, ownerLabel, createOwnerRow, listOwners, countActiveOwners,
} from '../services/groupOwner.service.js';
import { assertIdentityFree, revokeMemberSessions } from './groupAdmin.controller.js';

/**
 * Superadmin-only owner management (spec 2026-10-04 §4.4). Mounted under
 * /superadmin/groups/:id/owners behind requirePermission('restaurants'). There
 * is deliberately no chain-side route: only we mint or remove an owner.
 */

const LAST_OWNER_MESSAGE = 'A chain needs at least one active owner. Add another owner first, or deactivate the chain.';

/** Identity fields only. Tier, access, password and status are never read from here. */
export function buildOwnerPayload(body = {}) {
  return {
    name: typeof body.name === 'string' ? body.name.trim() : undefined,
    email: typeof body.email === 'string' && body.email.trim() ? body.email.trim().toLowerCase() : undefined,
    phone: body.phone ? normalizeStaffPhone(body.phone) || undefined : undefined,
    title: typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 60) : undefined,
  };
}

/** assertIdentityFree throws a 4xx; app.js masks every message in production, so answer it inline. */
function answerClientError(err, res, next) {
  if (err?.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
  return next(err);
}

const ownerFilter = (req) => ({ _id: req.params.oid, groupId: req.params.id, isOwner: true });
const auditTarget = (o) => ({ type: 'owner', id: o._id, label: ownerLabel(o) });

export async function listGroupOwners(req, res, next) {
  try {
    res.json({ owners: await listOwners(req.params.id) });
  } catch (err) { next(err); }
}

export async function createGroupOwner(req, res, next) {
  try {
    if (!(await RestaurantGroup.exists({ _id: req.params.id }))) return res.status(404).json({ error: 'Group not found' });
    const p = buildOwnerPayload(req.body);
    if (!p.email && !p.phone) return res.status(400).json({ error: 'An owner needs an email or a phone number to sign in with.' });
    const { password } = req.body || {};
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    await assertIdentityFree(p.email, p.phone);
    const created = await createOwnerRow({
      groupId: req.params.id, ...p, passwordHash: await hashPassword(password), createdBy: req.user?.id,
    });
    const owner = await GroupMember.findById(created._id).select(OWNER_PRIVATE_FIELDS).lean();
    await record(req, { groupId: req.params.id, action: 'owner.created', target: auditTarget(owner) });
    res.status(201).json({ owner });
  } catch (err) { answerClientError(err, res, next); }
}

export async function updateGroupOwner(req, res, next) {
  try {
    const owner = await GroupMember.findOne(ownerFilter(req));
    if (!owner) return res.status(404).json({ error: 'Owner not found' });
    const body = req.body || {};
    const p = buildOwnerPayload(body);
    const nextEmail = 'email' in body ? p.email : owner.email;
    const nextPhone = 'phone' in body ? p.phone : owner.phone;
    if (!nextEmail && !nextPhone) return res.status(400).json({ error: 'An owner needs an email or a phone number to sign in with.' });
    // Only CHANGED identities are checked: re-sending your own email is not a clash.
    await assertIdentityFree(
      'email' in body && p.email !== owner.email ? p.email : null,
      'phone' in body && p.phone !== owner.phone ? p.phone : null,
      owner._id,
    );
    if ('name' in body) owner.name = p.name;
    if ('email' in body) owner.email = p.email;
    if ('phone' in body) owner.phone = p.phone;
    if ('title' in body) owner.title = p.title || 'Owner';
    await owner.save();
    const out = await GroupMember.findById(owner._id).select(OWNER_PRIVATE_FIELDS).lean();
    await record(req, { groupId: req.params.id, action: 'owner.updated', target: auditTarget(out) });
    res.json({ owner: out });
  } catch (err) { answerClientError(err, res, next); }
}

/**
 * Deactivate, then verify. Counting first and then deactivating lets two
 * concurrent requests each see "one other owner left" and remove both. Here
 * each request deactivates first and re-counts: if no active owner remains on
 * an active chain, it puts its own owner back. Two racing requests can at
 * worst both revert — never both succeed.
 */
export async function deactivateGroupOwner(req, res, next) {
  try {
    const owner = await GroupMember.findOneAndUpdate(
      { ...ownerFilter(req), isActive: true },
      { $set: { isActive: false, deactivatedAt: new Date() } },
      { new: true },
    ).select(OWNER_PRIVATE_FIELDS);
    if (!owner) {
      const existing = await GroupMember.findOne(ownerFilter(req)).select(OWNER_PRIVATE_FIELDS).lean();
      if (!existing) return res.status(404).json({ error: 'Owner not found' });
      // Already inactive — idempotent, but still revoke: a first attempt may have saved and then failed to revoke.
      await revokeMemberSessions(existing._id);
      return res.json({ owner: existing });
    }
    const group = await RestaurantGroup.findById(req.params.id).select('isActive').lean();
    if (group?.isActive !== false && (await countActiveOwners(req.params.id)) === 0) {
      await GroupMember.updateOne({ _id: owner._id }, { $set: { isActive: true, deactivatedAt: null } });
      return res.status(409).json({ error: LAST_OWNER_MESSAGE, code: 'LAST_OWNER' });
    }
    await revokeMemberSessions(owner._id);
    await record(req, { groupId: req.params.id, action: 'owner.deactivated', target: auditTarget(owner) });
    res.json({ owner });
  } catch (err) { next(err); }
}

export async function reactivateGroupOwner(req, res, next) {
  try {
    const owner = await GroupMember.findOneAndUpdate(
      ownerFilter(req), { $set: { isActive: true, deactivatedAt: null } }, { new: true },
    ).select(OWNER_PRIVATE_FIELDS);
    if (!owner) return res.status(404).json({ error: 'Owner not found' });
    // Sessions stay revoked, same as executives: a killed token must not return.
    await record(req, { groupId: req.params.id, action: 'owner.reactivated', target: auditTarget(owner) });
    res.json({ owner });
  } catch (err) { next(err); }
}

export async function resetGroupOwnerPassword(req, res, next) {
  try {
    const { password } = req.body || {};
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    const owner = await GroupMember.findOneAndUpdate(
      ownerFilter(req), { $set: { passwordHash: await hashPassword(password) } }, { new: true },
    ).select(OWNER_PRIVATE_FIELDS);
    if (!owner) return res.status(404).json({ error: 'Owner not found' });
    await revokeMemberSessions(owner._id);
    await record(req, { groupId: req.params.id, action: 'owner.password_reset', target: auditTarget(owner) });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
