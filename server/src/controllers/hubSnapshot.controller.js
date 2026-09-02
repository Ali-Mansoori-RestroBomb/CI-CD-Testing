// server/src/controllers/hubSnapshot.controller.js
import crypto from 'node:crypto';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';

/** Roles that can actually use the POS. A kitchen screen does not log in to punch. */
const POS_ROLES = new Set(['manager', 'supervisor', 'cashier', 'captain']);

/**
 * May this agent have the snapshot?
 *
 * The snapshot carries password hashes, so it is a credential, and it goes ONLY to the
 * machine currently designated as this restaurant's hub — not to every paired agent.
 * A print agent in the kitchen has no business holding the staff roster.
 */
export function isDesignatedHub(restaurant, agentToken) {
  if (!restaurant?.flags?.offlineHub) return false;
  const designated = restaurant.hub?.agentId;
  if (!designated) return false;
  const agent = (restaurant.printAgents || []).find((a) => a.token === agentToken);
  return !!agent && agent.agentId === designated;
}

/**
 * Everything the POS needs to READ, and nothing else.
 *
 * Deliberately assembled field by field rather than by stripping a full document: the
 * restaurant document also holds the Dyno token secret, payment-gateway credentials and
 * every print agent's token, and a deny-list would leak the next secret somebody adds.
 *
 * `owner` is pulled in the SAME query as the rest of the shop fields (rather than a
 * second `Restaurant.findById`) — same behaviour, one round trip.
 */
export async function buildSnapshot(restaurantId) {
  const doc = await Restaurant.findById(restaurantId)
    .select('name slug segment settings plan flags currency timezone gst address phone owner')
    .lean();
  if (!doc) return null;
  // `owner` carries otpCode/otpExpiresAt/passwordHash alongside name/email/phone — kept
  // out of `restaurant` below (same shape the old two-query version produced) and used
  // only to build the owner's roster entry.
  const { owner, ...r } = doc;

  const [menuItems, tables, staff] = await Promise.all([
    MenuItem.find({ restaurantId, isDeleted: { $ne: true } })
      .select('name category price priceVariants zonePrices isAvailable availabilityMode course stationName addons tags image')
      .lean(),
    Table.find({ restaurantId, isActive: { $ne: false } }).select('name number label floorOrWing isAc capacity tableType').lean(),
    Staff.find({ restaurantId, isActive: true })
      .select('name email phone passwordHash role permissions customRoleId')
      .lean(),
  ]);

  const roster = staff
    .filter((s) => POS_ROLES.has(s.role) || s.role === 'custom')
    .map((s) => ({
      id: String(s._id), name: s.name, email: s.email, phone: s.phone,
      role: s.role, permissions: s.permissions || undefined, passwordHash: s.passwordHash,
    }));

  // The owner is not a Staff row but must be able to log in on the hub.
  if (owner?.passwordHash) {
    roster.push({
      id: String(restaurantId), name: owner.name, email: owner.email,
      phone: owner.phone, role: 'owner', passwordHash: owner.passwordHash,
    });
  }

  const body = {
    generatedAt: new Date().toISOString(),
    restaurant: r,
    categories: [...new Set(menuItems.map((m) => m.category).filter(Boolean))],
    menuItems,
    tables,
    staff: roster,
  };

  // Hash over the content, so an agent can tell a stale snapshot from a current one
  // without us tracking mtimes across two machines.
  body.version = crypto.createHash('sha256')
    .update(JSON.stringify({ ...body, generatedAt: undefined }))
    .digest('hex').slice(0, 16);

  return body;
}

export async function getHubSnapshot(req, res, next) {
  try {
    const header = req.headers?.authorization || '';
    const agentToken = header.startsWith('Bearer ')
      ? header.slice(7).trim()
      : String(req.headers?.['x-agent-token'] || '').trim();
    if (!agentToken) return res.status(401).json({ error: 'agent token required' });

    const restaurant = await Restaurant.findOne(
      { $or: [{ 'printAgents.token': agentToken }, { printAgentToken: agentToken }] },
      'flags hub printAgents plan',
    ).lean();
    if (!restaurant) return res.status(401).json({ error: 'unknown agent token' });

    if (!isDesignatedHub(restaurant, agentToken)) {
      return res.status(403).json({ error: 'this device is not the designated hub' });
    }
    if (!restaurant.plan?.isActive) {
      return res.status(403).json({ error: 'plan is not active' });
    }

    const snapshot = await buildSnapshot(restaurant._id);
    if (!snapshot) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(snapshot);
  } catch (err) { next(err); }
}
