// server/src/controllers/hubSnapshot.controller.js
import crypto from 'node:crypto';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import TableSession from '../models/TableSession.js';
import Order from '../models/Order.js';
import Offer from '../models/Offer.js';
import { hasPlanFeature } from '../config/plans.js';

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
 * Branches of `settings` the POS actually reads, found by grepping the CLIENT for
 * `settings.` usages on the operational punch/print/kitchen surfaces — not guessed:
 * QsrPosPage.jsx, spotmap/{SpotMapPage,OrderScreen,SettleSheet,RunningOrderSheet,
 * FullScreenPos}.jsx, TakeOrderPage.jsx (reads none), pages/kitchen/{KitchenDisplay,
 * kitchenUtils}.* + utils/kitchenDisplay.js, services/escpos/{bill,kot}.js,
 * utils/billPrinterReady.js. Every other branch of `settings` — including
 * `inventoryLock.pinHash`, `kiosk.exitPinHash` and `marketing.googleBusiness.
 * refreshTokenEnc` — is left out on purpose: an ambiguous or unread branch is
 * omitted rather than guessed at, because 2B can add what it turns out to need but
 * a leaked credential cannot be un-sent.
 */
const SETTINGS_ALLOW_LIST = [
  'fastPos', 'deliveryEnabled', 'categoryOrder', 'gstRatePercent', 'categoryColors',
  'discounts', 'charges', 'fastOrderMode', 'fastKeys', 'timezone', 'businessDayStart',
  'operatingHours', 'whatsapp', 'kitchen', 'printerType', 'zonePricing',
  // The owner's feature switches. getPlanFeatures applies them last, so a switch the
  // owner turned off must travel or the hub would offer a feature the cloud hides.
  'smartFeatures',
  // A plain boolean the cloud's own getActiveOrdersByTable echoes back on that
  // response. Named here so the hub's copy of that route can answer honestly rather
  // than reporting a hard-coded false at every store that has it switched on.
  'requireTableOccupancy',
];

/**
 * Offer fields the POS evaluates when applying a deal — `offerEligibility.js`,
 * `autoCombos.js` and `OrderScreen.jsx` on the client, plus the date/window/day gates
 * the hub re-checks at request time. Named field by field like everything else here:
 * an Offer holds nothing secret today, but nothing about that is guaranteed tomorrow,
 * and this file's whole discipline is that a new field ships only when someone names it.
 */
const OFFER_FIELDS = [
  'label', 'type', 'value', 'minOrderAmount', 'code', 'itemIds', 'startAt', 'endAt',
  'isActive', 'maxUses', 'usageCount', 'comboItems', 'comboPrice', 'priceOverrides',
  'dailyWindow', 'days',
];

/**
 * Everything the POS needs to READ, and nothing else.
 *
 * Deliberately assembled field by field rather than by stripping a full document: the
 * restaurant document also holds the Dyno token secret, payment-gateway credentials and
 * every print agent's token, and a deny-list would leak the next secret somebody adds.
 * `settings` gets the same treatment one level down — it is never selected as a whole
 * subtree (see SETTINGS_ALLOW_LIST above), because it also holds three real credentials:
 * settings.inventoryLock.pinHash, settings.kiosk.exitPinHash and
 * settings.marketing.googleBusiness.refreshTokenEnc.
 *
 * `owner` is pulled in the SAME query as the rest of the shop fields (rather than a
 * second `Restaurant.findById`) — same behaviour, one round trip.
 */
export async function buildSnapshot(restaurantId) {
  const doc = await Restaurant.findById(restaurantId)
    .select([
      'name', 'slug', 'segment', 'flags', 'owner', 'plan.tier', 'plan.isActive',
      // The per-shop feature grants of a Custom plan (fastPos, waitlist, ...). Without
      // them the hub resolves a Custom shop's features from tier alone and every grant
      // reads false — Fast POS looked switched off and the nav fell back to the old
      // "Take order" screen. Plain booleans/numbers; billing notes and prices stay out.
      'plan.featureOverrides',
      // The tills the cloud has already labelled. The hub needs the labels — NOT to
      // match a device by id, which cannot work (a tablet's deviceId is origin-scoped,
      // so on the hub origin it is one the cloud has never seen) — but to know which
      // letters are taken, so a reference it issues during an outage cannot collide
      // with one already printed on a slip. See print-agent-desktop/src/hub/
      // deviceRegistry.js and spec §6.
      'offlineDevices',
      ...SETTINGS_ALLOW_LIST.map((k) => `settings.${k}`),
    ].join(' '))
    .lean();
  if (!doc) return null;
  // `owner` carries otpCode/otpExpiresAt/passwordHash alongside name/email/phone — kept
  // out of `restaurant` below (same shape the old two-query version produced) and used
  // only to build the owner's roster entry.
  //
  // `offlineDevices` is pulled out for the same reason: it belongs at the TOP level of
  // the snapshot, beside tables and staff, and is rebuilt field by field below — not
  // spread into `restaurant` as whatever the document happens to hold.
  const { owner, settings: rawSettings, offlineDevices: rawOfflineDevices, ...rest } = doc;

  // Rebuilt field by field even though the select above already narrowed the DB
  // projection — belt and suspenders: a future edit to the select array above
  // cannot silently widen what ships just by adding a path here without also
  // adding it below.
  const settings = {};
  for (const key of SETTINGS_ALLOW_LIST) {
    if (rawSettings && rawSettings[key] !== undefined) settings[key] = rawSettings[key];
  }
  const r = { ...rest, settings };

  const [menuItems, tables, staff, openSessionRows, offerRows] = await Promise.all([
    // Sorted to match the cloud exactly: menu.controller.js's listItems (which also
    // answers /menu/order-items) sorts { category: 1, sortOrder: 1 }, and
    // table.controller.js's list sorts { tableNumber: 1 }. Without this the hub's
    // /menu/order-items and /tables(/for-order) come back in whatever order Mongo
    // happens to return them in — on a real floor that is a scrambled table picker
    // and a shuffled menu grid, against counter staff working from muscle memory.
    // `prepTime` rides along for the spot map's overdue colouring: a tile's allowance is
    // prep + buffer (useSpotMapData's `allowedMinutes`), and without it every occupied
    // spot computes a zero-minute allowance and goes red immediately.
    MenuItem.find({ restaurantId })
      .select('name category price priceVariants zonePrices isAvailable availabilityMode courseOrder stationName modifierGroups imageUrl prepTime')
      .sort({ category: 1, sortOrder: 1 })
      .lean(),
    Table.find({ restaurantId, isActive: { $ne: false } })
      .select('tableNumber label floorOrWing isAc capacity tableType')
      .sort({ tableNumber: 1 })
      .lean(),
    Staff.find({ restaurantId, isActive: true })
      .select('name email phone passwordHash role permissions customRoleId')
      .lean(),
    // The running bills. `endedAt: null` is the same open-session predicate every
    // by-table lookup on the cloud uses (and the partial unique index is built on).
    // `ownerTokenHash` — a real bcrypt credential on this document — is deliberately
    // not selected.
    TableSession.find({ restaurantId, endedAt: null })
      // The WHOLE manualDiscount, not just its amount: computeSessionBill reads
      // `replacedOffer`, `discountType`/`type`, `value` and `maxAmount` to reproduce the
      // legacy percentage/fixed semantics, and falls back to `amount` only when those
      // are missing. Selecting `.amount` alone silently pushed every hub bill down that
      // fallback, so a "10% up to 100" preset would have billed differently offline
      // than online — the one thing sharing the math exists to prevent.
      // customerName/Phone ride along because getTableBill's payload carries them.
      .select('tableId startedAt billRequestedAt payment.status manualDiscount mergedTableIds customerName customerPhone')
      .lean(),
    Offer.find({ restaurantId, isActive: true, endAt: { $gte: new Date() } })
      .select(OFFER_FIELDS.join(' '))
      .sort({ startAt: -1 })
      .lean(),
  ]);

  // The orders ON those sessions — a second round trip because it depends on the first.
  // Same field set the cloud's own getActiveOrdersByTable selects, minus `customerId`
  // (it uses that only for a returning-guest lookup the hub cannot do) and plus
  // `tableId` (the hub folds op-log punches in by table).
  const openOrderRows = openSessionRows.length
    ? await Order.find({ restaurantId, sessionId: { $in: openSessionRows.map((s) => s._id) } })
      // `charges`, `appliedOffer` and `appliedCombos` are read by computeSessionBill
      // (cappedOfferDiscountForOrder / cappedComboDiscountForOrder and the charges
      // loop). Without them an order that carried an offer or a service charge online
      // would total differently on the hub.
      .select('orderNumber status sessionId tableId customerName total subtotal roundOff items charges appliedOffer appliedCombos createdAt')
      .sort({ createdAt: -1 })
      .lean()
    : [];

  // `restaurantId` rides on every roster entry because the cloud's own login
  // response carries it (auth.controller.js's `res.json({ user: { ... } })`, both
  // the owner and the staff branches), and client/src/components/ProtectedOwner.jsx
  // bounces ANY user with no `restaurantId` back to /login. Omitting it here was
  // Critical #2 of the final review: a staff member could authenticate on the hub
  // and then be redirected straight back to the login form on every POS screen.
  const restaurantIdStr = String(restaurantId);

  const roster = staff
    .filter((s) => POS_ROLES.has(s.role) || s.role === 'custom')
    .map((s) => ({
      id: String(s._id), restaurantId: restaurantIdStr, name: s.name, email: s.email, phone: s.phone,
      role: s.role, permissions: s.permissions || undefined,
      // A custom-role member usually carries no `permissions` of their own — their
      // access comes entirely from the linked CustomRole preset (#28). Without this
      // id the hub has a password hash and nothing to enforce it against. 2A only
      // serves reads, so that gap isn't exploitable yet; 2B (which adds writes) must
      // gate on it.
      customRoleId: s.customRoleId ? String(s.customRoleId) : undefined,
      passwordHash: s.passwordHash,
    }));

  // The owner is not a Staff row but must be able to log in on the hub.
  if (owner?.passwordHash) {
    roster.push({
      id: restaurantIdStr, restaurantId: restaurantIdStr, name: owner.name, email: owner.email,
      phone: owner.phone, role: 'owner', passwordHash: owner.passwordHash,
    });
  }

  // Named field by field, never spread. `registeredAt`/`lastSeenAt` are operational
  // bookkeeping the hub has no use for, and this array is exactly the kind of place the
  // next credential would ride in unnoticed — the same discipline SETTINGS_ALLOW_LIST
  // exists for, applied one level down.
  const offlineDevices = (rawOfflineDevices || [])
    .filter((d) => d?.deviceId && d?.label)
    .map((d) => ({ deviceId: String(d.deviceId), label: String(d.label), areaName: d.areaName }));

  /**
   * The floor's running state, rebuilt field by field like everything else.
   *
   * This is the snapshot content Plan 2A deferred and 2B never collected, which left
   * the hub with nothing to answer `/orders/active-by-table` with — so the spot map
   * rendered zero spots and dine-in could not be punched on the hub at all
   * (Critical #4). The hub overlays its own op-log on top of these, so a table shows
   * its pre-outage bill plus whatever has been punched since.
   */
  const openSessions = openSessionRows.map((s) => ({
    _id: String(s._id),
    tableId: String(s.tableId),
    startedAt: s.startedAt,
    billRequestedAt: s.billRequestedAt,
    paymentStatus: s.payment?.status === 'paid' ? 'paid' : 'unpaid',
    // Kept: the spot map's tile reads this one number.
    manualDiscountAmount: s.manualDiscount?.amount ?? null,
    /**
     * The WHOLE discount, not just its amount, because the hub bills with the cloud's
     * own `computeSessionBill` and that reads `discountType`/`type`, `value`,
     * `maxAmount` and `replacedOffer` FIRST, falling back to `amount` only when they
     * are absent. Sending the amount alone pushed every preset down that fallback: a
     * "10% up to 20" would have billed the persisted amount instead of the cap.
     */
    manualDiscount: s.manualDiscount
      ? {
        type: s.manualDiscount.type ?? s.manualDiscount.discountType ?? null,
        discountType: s.manualDiscount.discountType ?? s.manualDiscount.type ?? null,
        value: s.manualDiscount.value ?? null,
        amount: s.manualDiscount.amount ?? null,
        maxAmount: s.manualDiscount.maxAmount ?? null,
        replacedOffer: s.manualDiscount.replacedOffer === true,
        name: s.manualDiscount.name ?? s.manualDiscount.presetName ?? null,
      }
      : null,
    // The guest the table was opened for — getTableBill's payload carries these, and
    // the settle screen shows them.
    customerName: s.customerName || null,
    customerPhone: s.customerPhone || null,
    mergedTableIds: (s.mergedTableIds || []).map(String),
  }));

  const openOrders = openOrderRows.map((o) => ({
    _id: String(o._id),
    orderNumber: o.orderNumber,
    status: o.status,
    sessionId: String(o.sessionId),
    tableId: o.tableId ? String(o.tableId) : null,
    customerName: o.customerName || null,
    total: o.total,
    // Everything below is read by `computeSessionBill` when the hub bills a table.
    // Omitting them did not fail loudly — it billed a DIFFERENT number: an offer or a
    // service charge silently vanished from the total.
    subtotal: o.subtotal ?? null,
    roundOff: o.roundOff ?? null,
    charges: (o.charges || []).map((c) => ({ name: c.name, amount: c.amount })),
    appliedOffer: o.appliedOffer
      ? { discountAmount: o.appliedOffer.discountAmount ?? 0, label: o.appliedOffer.label ?? null }
      : null,
    appliedCombos: (o.appliedCombos || []).map((c) => ({
      discountAmount: c.discountAmount ?? 0,
      label: c.label ?? null,
    })),
    createdAt: o.createdAt,
    // Named, not spread: an order line also carries `openItemBy` and aggregator ids the
    // POS has no use for on a hub. `taxExempt` and the voided flag DO travel — the
    // first keeps an exempt line out of the tax base, the second keeps a cancelled line
    // off the bill entirely, and dropping either bills the customer the wrong amount.
    items: (o.items || []).map((it) => ({
      menuItemId: it.menuItemId ? String(it.menuItemId) : null,
      name: it.name,
      quantity: it.quantity,
      price: it.price,
      ...(it.taxExempt === true ? { taxExempt: true } : {}),
      ...(it.billAdjustment?.voided === true ? { billAdjustment: { voided: true } } : {}),
    })),
  }));

  const offers = offerRows.map((o) => {
    const out = { _id: String(o._id) };
    for (const k of OFFER_FIELDS) if (o[k] !== undefined) out[k] = o[k];
    return out;
  });

  const body = {
    generatedAt: new Date().toISOString(),
    restaurant: r,
    offlineDevices,
    openSessions,
    openOrders,
    offers,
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
    // The snapshot is the only hub surface that was checking `plan.isActive` alone.
    // Every sibling — the `hub:role` socket push (order.socket.js) and the HTTP
    // routes gated by requirePlanFeature('offlineMode') (restaurant.routes.js) —
    // also requires the `offlineMode` Growth+ feature, not just an active plan on
    // any tier. Without this, a store that drops to Starter (or has offlineMode
    // switched off by a plan override) keeps handing its whole staff roster —
    // bcrypt hashes included — to anything still holding the agent token: the
    // credential outlives the entitlement. Mirrors the socket's own check rather
    // than re-deriving the plan table inline.
    if (!hasPlanFeature(restaurant, 'offlineMode')) {
      return res.status(403).json({ error: 'offline mode is not on your plan' });
    }

    const snapshot = await buildSnapshot(restaurant._id);
    if (!snapshot) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(snapshot);
  } catch (err) { next(err); }
}
