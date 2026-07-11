import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import { signToken } from '../services/auth.service.js';
import { createLoginSession } from '../services/sessionCreate.js';
import { setAuthCookie, AUTH_COOKIE } from '../services/cookieAuth.js';

async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId);
}

export async function getGroupMe(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = group.branches.map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } })
      .select('name city isActive logo').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    const branches = group.branches.map((b) => {
      const r = byId[String(b.restaurantId)] || {};
      return {
        restaurantId: String(b.restaurantId),
        name: r.name || 'Unknown branch',
        city: r.city || null,
        logo: r.logo || null,
        access: b.access,
        isActive: r.isActive !== false,
      };
    });
    res.json({ group: { id: String(group._id), name: group.name, logo: group.logo || null }, branches });
  } catch (err) { next(err); }
}

export async function enterBranch(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rid = String(req.params.rid);
    const link = group.branches.find((b) => String(b.restaurantId) === rid);
    if (!link) return res.status(403).json({ error: 'Not a branch of your group.' });
    const resto = await Restaurant.findById(rid).select('name isActive').lean();
    if (!resto) return res.status(404).json({ error: 'Branch not found' });

    const token = signToken({
      id: group._id.toString(),
      role: 'owner',
      restaurantId: rid,
      actingAs: 'group',
      groupId: group._id.toString(),
      access: link.access,
      email: group.owner.email,
    });
    await createLoginSession(token, group._id, 'Restaurant', rid, req);
    setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
    res.json({ token, restaurantId: rid, access: link.access, branchName: resto.name });
  } catch (err) { next(err); }
}

export async function getGroupSummary(req, res) { res.json({ branches: [], totals: {} }); }
