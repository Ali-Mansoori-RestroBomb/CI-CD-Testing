import mongoose from 'mongoose';
import DynoCatalog from '../models/DynoCatalog.js';
import { bestMatches } from '../services/itemMatcher.service.js';
import { markAutoSatisfied } from '../services/opsAutoSatisfy.service.js';

function resIdFor(restaurant, vendor) {
  return vendor === 'swiggy'
    ? restaurant.integrations?.dyno?.swiggyResId
    : restaurant.integrations?.dyno?.zomatoResId;
}

export async function getStatus(req, res) {
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid).lean();
  const d = r?.integrations?.dyno || {};
  res.json({
    enabled: !!d.enabled,
    swiggy: {
      configured: !!d.swiggyResId,
      resId: d.swiggyResId || null,
      pausedUntil: d.swiggy?.pausedUntil || null,
      lastWebhookAt: d.swiggy?.lastWebhookAt || null,
      lastPolledAt: d.swiggy?.lastPolledAt || null,
    },
    zomato: {
      configured: !!d.zomatoResId,
      resId: d.zomatoResId || null,
      pausedUntil: d.zomato?.pausedUntil || null,
      lastWebhookAt: d.zomato?.lastWebhookAt || null,
      lastPolledAt: d.zomato?.lastPolledAt || null,
    },
  });
}

export async function connect(req, res) {
  const { swiggyResId, zomatoResId } = req.body || {};
  const Restaurant = mongoose.model('Restaurant');
  const update = { 'integrations.dyno.enabled': true };
  if (swiggyResId !== undefined) update['integrations.dyno.swiggyResId'] = swiggyResId || null;
  if (zomatoResId !== undefined) update['integrations.dyno.zomatoResId'] = zomatoResId || null;
  await Restaurant.updateOne({ _id: req.params.rid }, { $set: update });
  res.json({ ok: true });
}

export async function testConnection(req, res) {
  const { vendor } = req.params;
  if (!['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ error: 'bad vendor' });
  }
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid).lean();
  const resId = resIdFor(r, vendor);
  if (!resId) return res.status(400).json({ error: 'not configured' });
  // In the token-in-path architecture, "connection" is proven by Dyno calling us.
  // Use tokenLastUsedAt (set by verifyDynoToken on each inbound request) as the liveness signal.
  const lastSeen = r?.integrations?.dyno?.tokenLastUsedAt || null;
  const catalog = await DynoCatalog.findOne({ restaurantId: r._id, vendor }).lean();
  const itemCount = Array.isArray(catalog?.payload?.items) ? catalog.payload.items.length : 0;
  res.json({ ok: !!lastSeen, lastSeen, itemCount });
}

export async function getCatalog(req, res) {
  const { vendor } = req.params;
  if (!['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ error: 'bad vendor' });
  }
  const Restaurant = mongoose.model('Restaurant');
  const MenuItem = mongoose.model('MenuItem');
  const r = await Restaurant.findById(req.params.rid).lean();
  const resId = resIdFor(r, vendor);
  if (!resId) return res.status(400).json({ error: 'not configured' });

  // Read catalog from the DynoCatalog snapshot pushed by Dyno via POST /items.
  const cat = await DynoCatalog.findOne({ restaurantId: r._id, vendor }).lean();
  const dynoItems = Array.isArray(cat?.payload?.items) ? cat.payload.items : [];
  const ourMenu = await MenuItem.find({ restaurantId: r._id }).select('_id name').lean();
  const matches = bestMatches(ourMenu, dynoItems);
  res.json({ items: dynoItems, matches, fetchedAt: cat?.fetchedAt || null });
}

export async function pause(req, res) {
  const { vendor } = req.params;
  if (!['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ error: 'bad vendor' });
  }
  const minutes = Number(req.body?.minutes || 60);
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid).lean();
  const resId = resIdFor(r, vendor);
  if (!resId) return res.status(400).json({ error: 'not configured' });
  // In the token-in-path model, pause is a local state — GET /orders/status returns
  // pausedUntil so Dyno knows not to send new orders during the window.
  const until = new Date(Date.now() + minutes * 60_000);
  await Restaurant.updateOne(
    { _id: r._id },
    { $set: { [`integrations.dyno.${vendor}.pausedUntil`]: until } }
  );
  res.json({ ok: true, pausedUntil: until });
}

export async function resume(req, res) {
  const { vendor } = req.params;
  if (!['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ error: 'bad vendor' });
  }
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid).lean();
  const resId = resIdFor(r, vendor);
  if (!resId) return res.status(400).json({ error: 'not configured' });
  // Read before overwriting: Resume on a vendor that was never (or no longer)
  // paused is a no-op write, and must not tick "aggregator live" — the checklist
  // item means the outlet brought a paused channel back, not that this endpoint
  // was merely called. Must be CURRENTLY in effect, not merely set: nothing
  // clears `pausedUntil` once it elapses (there is no cron sweeping it), so a
  // manual pause from yesterday that nobody explicitly resumed would otherwise
  // still read as "paused" — next morning's Resume click on an
  // effectively-already-live vendor would wrongly tick the signal.
  const pausedUntil = r?.integrations?.dyno?.[vendor]?.pausedUntil;
  const wasPaused = !!(pausedUntil && new Date(pausedUntil).getTime() > Date.now());
  await Restaurant.updateOne(
    { _id: r._id },
    { $set: { [`integrations.dyno.${vendor}.pausedUntil`]: null } }
  );
  // Tick the ops checklist's aggregator task, if this outlet has one (fire-and-forget).
  // req.params.rid is already tenant-scoped by requireOwnRestaurant (aggregator.routes.js).
  if (wasPaused) markAutoSatisfied(req.params.rid, 'aggregator_live');
  res.json({ ok: true });
}

export async function syncHistory(req, res) {
  // In the token-in-path model there is no outbound pull from Dyno.
  // Historical backfill happens via the POST /orders/history webhook endpoint.
  // Return a 410 so callers know to use the new flow.
  res.status(410).json({
    error: 'sync_history_removed',
    message: 'Manual history pull is no longer supported. Use POST /webhooks/aggregator/:token/orders/history.',
  });
}

export async function listAlerts(req, res) {
  const AggregatorAlert = mongoose.model('AggregatorAlert');
  const status = String(req.query?.status || 'open');
  const query = { restaurantId: req.params.rid };
  if (status === 'open') query.dismissedAt = null;
  else if (status === 'dismissed') query.dismissedAt = { $ne: null };
  const alerts = await AggregatorAlert.find(query)
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  res.json({ alerts });
}

export async function dismissAlert(req, res) {
  const AggregatorAlert = mongoose.model('AggregatorAlert');
  await AggregatorAlert.updateOne(
    { _id: req.params.id, restaurantId: req.params.rid },
    { $set: { dismissedAt: new Date() } }
  );
  res.json({ ok: true });
}
