import mongoose from 'mongoose';
import dynoClient, { resolveToken } from '../services/dynoClient.js';
import { bestMatches } from '../services/itemMatcher.service.js';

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
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  const resId = resIdFor(r, vendor);
  if (!token || !resId) return res.status(400).json({ error: 'not configured' });
  const result = await dynoClient.listItems(vendor, resId, token);
  if (!result.ok) return res.status(502).json({ error: 'dyno_unreachable', status: result.status });
  const count = Array.isArray(result.data?.items) ? result.data.items.length : 0;
  res.json({ ok: true, itemCount: count });
}

export async function getCatalog(req, res) {
  const { vendor } = req.params;
  if (!['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ error: 'bad vendor' });
  }
  const Restaurant = mongoose.model('Restaurant');
  const MenuItem = mongoose.model('MenuItem');
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  const resId = resIdFor(r, vendor);
  if (!token || !resId) return res.status(400).json({ error: 'not configured' });

  const result = await dynoClient.listItems(vendor, resId, token);
  if (!result.ok) return res.status(502).json({ error: 'dyno_unreachable' });

  const dynoItems = Array.isArray(result.data?.items) ? result.data.items : [];
  const ourMenu = await MenuItem.find({ restaurantId: r._id }).select('_id name').lean();
  const matches = bestMatches(ourMenu, dynoItems);
  res.json({ items: dynoItems, matches });
}

export async function pause(req, res) {
  const { vendor } = req.params;
  if (!['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ error: 'bad vendor' });
  }
  const minutes = Number(req.body?.minutes || 60);
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  const resId = resIdFor(r, vendor);
  if (!token || !resId) return res.status(400).json({ error: 'not configured' });
  const result = await dynoClient.closeOutlet(vendor, resId, minutes, token);
  if (!result.ok) return res.status(502).json({ error: 'dyno_error', status: result.status });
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
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  const resId = resIdFor(r, vendor);
  if (!token || !resId) return res.status(400).json({ error: 'not configured' });
  const result = await dynoClient.reopenOutlet(vendor, resId, token);
  if (!result.ok) return res.status(502).json({ error: 'dyno_error' });
  await Restaurant.updateOne(
    { _id: r._id },
    { $set: { [`integrations.dyno.${vendor}.pausedUntil`]: null } }
  );
  res.json({ ok: true });
}

export async function syncHistory(req, res) {
  const hours = Number(req.body?.hours || 24);
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  if (!token) return res.status(400).json({ error: 'not configured' });

  const { ingestOne } = await import('../services/aggregatorSync.service.js');
  const { getRingService } = await import('../services/aggregatorRing.singleton.js');
  const { getSocketEmitter } = await import('../sockets/order.socket.js');

  const from = new Date(Date.now() - hours * 3600_000).toISOString();
  const to = new Date().toISOString();
  let inserted = 0, duplicates = 0, errors = 0;

  for (const vendor of ['swiggy', 'zomato']) {
    const resId = resIdFor(r, vendor);
    if (!resId) continue;
    const result = await dynoClient.listOrderHistory(vendor, resId, token, from, to);
    if (!result.ok) { errors++; continue; }
    const orders = Array.isArray(result.data?.orders) ? result.data.orders : [];
    for (const raw of orders) {
      const payload = { vendor, orderId: raw.order_id || raw.orderId, resId, status: raw.status, data: raw };
      const ingestResult = await ingestOne(payload, {
        dynoClient,
        ringService: getRingService(),
        emit: getSocketEmitter(),
      });
      if (ingestResult.status === 'created') inserted++;
      else if (ingestResult.status === 'duplicate') duplicates++;
      else errors++;
    }
  }
  res.json({ inserted, duplicates, errors });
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
