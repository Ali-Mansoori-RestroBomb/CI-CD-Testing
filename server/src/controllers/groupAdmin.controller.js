import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { hashPassword } from '../services/auth.service.js';

function emailRegexExact(raw) {
  const escaped = String(raw).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

async function emailTaken(email) {
  const rx = emailRegexExact(email);
  const [r, s, g] = await Promise.all([
    Restaurant.findOne({ 'owner.email': rx }).select('_id').lean(),
    Staff.findOne({ email: rx }).select('_id').lean(),
    RestaurantGroup.findOne({ 'owner.email': rx }).select('_id').lean(),
  ]);
  return Boolean(r || s || g);
}

export async function listGroups(req, res, next) {
  try {
    const groups = await RestaurantGroup.find().select('name owner.email owner.name branches isActive createdAt').lean();
    res.json({ groups: groups.map((g) => ({ id: String(g._id), name: g.name, ownerEmail: g.owner?.email, ownerName: g.owner?.name, branchCount: g.branches?.length || 0, isActive: g.isActive, createdAt: g.createdAt })) });
  } catch (err) { next(err); }
}

export async function createGroup(req, res, next) {
  try {
    const { name, ownerName, ownerEmail, ownerPhone, password } = req.body;
    if (!name || !ownerName || !ownerEmail || !ownerPhone || !password) return res.status(400).json({ error: 'Missing required fields' });
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    if (await emailTaken(ownerEmail)) return res.status(409).json({ error: 'Email already in use by another account' });
    const group = await RestaurantGroup.create({
      name, createdBy: req.user?.id,
      owner: { name: ownerName, email: String(ownerEmail).trim().toLowerCase(), phone: ownerPhone, passwordHash: await hashPassword(password) },
    });
    res.status(201).json({ id: String(group._id), name: group.name });
  } catch (err) { next(err); }
}

export async function getGroup(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.params.id).lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = group.branches.map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    res.json({ id: String(group._id), name: group.name, isActive: group.isActive,
      owner: { name: group.owner?.name, email: group.owner?.email, phone: group.owner?.phone },
      branches: group.branches.map((b) => ({ restaurantId: String(b.restaurantId), name: byId[String(b.restaurantId)]?.name || 'Unknown', city: byId[String(b.restaurantId)]?.city || null, access: b.access })) });
  } catch (err) { next(err); }
}

export async function updateGroup(req, res, next) {
  try {
    const { name, isActive } = req.body;
    const set = {};
    if (name !== undefined) set.name = name;
    if (isActive !== undefined) set.isActive = !!isActive;
    const group = await RestaurantGroup.findByIdAndUpdate(req.params.id, { $set: set }, { new: true });
    if (!group) return res.status(404).json({ error: 'Group not found' });
    res.json({ id: String(group._id), name: group.name, isActive: group.isActive });
  } catch (err) { next(err); }
}

export async function attachBranch(req, res, next) {
  try {
    const { restaurantId, access } = req.body;
    if (!restaurantId) return res.status(400).json({ error: 'restaurantId required' });
    const resto = await Restaurant.findById(restaurantId).select('groupId').lean();
    if (!resto) return res.status(404).json({ error: 'Restaurant not found' });
    if (resto.groupId) return res.status(409).json({ error: 'Branch already belongs to a group' });
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (group.branches.some((b) => String(b.restaurantId) === String(restaurantId))) return res.status(409).json({ error: 'Already attached' });
    group.branches.push({ restaurantId, access: access === 'view' ? 'view' : 'full' });
    await group.save();
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { groupId: group._id } });
    res.json({ ok: true, branchCount: group.branches.length });
  } catch (err) { next(err); }
}

export async function updateBranchAccess(req, res, next) {
  try {
    const { access } = req.body;
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const link = group.branches.find((b) => String(b.restaurantId) === String(req.params.rid));
    if (!link) return res.status(404).json({ error: 'Branch not in group' });
    link.access = access === 'view' ? 'view' : 'full';
    await group.save();
    res.json({ ok: true, access: link.access });
  } catch (err) { next(err); }
}

export async function detachBranch(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    group.branches = group.branches.filter((b) => String(b.restaurantId) !== String(req.params.rid));
    await group.save();
    await Restaurant.updateOne({ _id: req.params.rid, groupId: group._id }, { $set: { groupId: null } });
    res.json({ ok: true, branchCount: group.branches.length });
  } catch (err) { next(err); }
}

export async function resetGroupPassword(req, res, next) {
  try {
    const { password } = req.body;
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    group.owner.passwordHash = await hashPassword(password);
    await group.save();
    res.json({ ok: true });
  } catch (err) { next(err); }
}
