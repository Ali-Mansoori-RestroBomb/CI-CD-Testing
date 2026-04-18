import mongoose from 'mongoose';
import dynoClient, { resolveToken } from './dynoClient.js';

/**
 * Auto-pause Swiggy + Zomato for a restaurant.
 * Called when: kitchen marked closed for day, accepting-orders flipped off.
 */
export async function autoPauseAggregators(restaurantId, { minutes = 600, reason = 'auto' } = {}) {
  const Restaurant = mongoose.model('Restaurant');
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant?.integrations?.dyno?.enabled) return;
  const token = resolveToken(restaurant);
  if (!token) return;

  const until = new Date(Date.now() + minutes * 60_000);
  const updates = {};

  if (restaurant.integrations.dyno.swiggyResId) {
    const res = await dynoClient.closeOutlet('swiggy', restaurant.integrations.dyno.swiggyResId, minutes, token);
    if (res.ok) updates['integrations.dyno.swiggy.pausedUntil'] = until;
  }
  if (restaurant.integrations.dyno.zomatoResId) {
    const res = await dynoClient.closeOutlet('zomato', restaurant.integrations.dyno.zomatoResId, minutes, token);
    if (res.ok) updates['integrations.dyno.zomato.pausedUntil'] = until;
  }

  if (Object.keys(updates).length > 0) {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: updates });
  }
}

export async function autoResumeAggregators(restaurantId) {
  const Restaurant = mongoose.model('Restaurant');
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant?.integrations?.dyno?.enabled) return;
  const token = resolveToken(restaurant);
  if (!token) return;

  const updates = {};
  if (restaurant.integrations.dyno.swiggyResId) {
    const res = await dynoClient.reopenOutlet('swiggy', restaurant.integrations.dyno.swiggyResId, token);
    if (res.ok) updates['integrations.dyno.swiggy.pausedUntil'] = null;
  }
  if (restaurant.integrations.dyno.zomatoResId) {
    const res = await dynoClient.reopenOutlet('zomato', restaurant.integrations.dyno.zomatoResId, token);
    if (res.ok) updates['integrations.dyno.zomato.pausedUntil'] = null;
  }

  if (Object.keys(updates).length > 0) {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: updates });
  }
}

export default { autoPauseAggregators, autoResumeAggregators };
