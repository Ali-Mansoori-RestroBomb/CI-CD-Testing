import mongoose from 'mongoose';
import { encryptSecret } from '../utils/encryption.js';

export async function setToken(req, res) {
  const { accessToken } = req.body || {};
  if (!accessToken || accessToken.length < 8) {
    return res.status(400).json({ error: 'token too short' });
  }
  const Restaurant = mongoose.model('Restaurant');
  await Restaurant.updateOne(
    { _id: req.params.rid },
    { $set: { 'integrations.dyno.accessTokenEncrypted': encryptSecret(accessToken) } }
  );
  res.json({ ok: true });
}

export async function setFeature(req, res) {
  const enabled = !!req.body?.enabled;
  const Restaurant = mongoose.model('Restaurant');
  await Restaurant.updateOne(
    { _id: req.params.rid },
    { $set: { 'plan.featureOverrides.aggregatorSync': enabled } }
  );
  res.json({ ok: true, enabled });
}

export async function health(req, res) {
  const Restaurant = mongoose.model('Restaurant');
  const AggregatorAlert = mongoose.model('AggregatorAlert');
  const since = new Date(Date.now() - 24 * 3600_000);

  const connected = await Restaurant.find({ 'integrations.dyno.enabled': true })
    .select('name integrations.dyno')
    .lean();

  const rows = connected.map((r) => ({
    restaurantId: r._id,
    name: r.name,
    swiggyConfigured: !!r.integrations.dyno.swiggyResId,
    zomatoConfigured: !!r.integrations.dyno.zomatoResId,
    lastSwiggyWebhook: r.integrations.dyno.swiggy?.lastWebhookAt,
    lastZomatoWebhook: r.integrations.dyno.zomato?.lastWebhookAt,
  }));

  const alertCounts = await AggregatorAlert.aggregate([
    { $match: { createdAt: { $gte: since } } },
    { $group: { _id: '$type', count: { $sum: 1 } } },
  ]);

  res.json({ connected: rows, alertCounts24h: alertCounts });
}
