import mongoose from 'mongoose';

/**
 * Auto-pause Swiggy + Zomato for a restaurant.
 * In the token-in-path model, "pause" is a local state stored on the Restaurant doc.
 * The GET /orders/status polling endpoint reads pausedUntil and returns it to Dyno.
 *
 * Called when: kitchen marked closed for day, accepting-orders flipped off.
 */
export async function autoPauseAggregators(restaurantId, { minutes = 600 } = {}) {
  const Restaurant = mongoose.model('Restaurant');
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant?.integrations?.dyno?.enabled) return;

  const until = new Date(Date.now() + minutes * 60_000);
  const updates = {};

  if (restaurant.integrations.dyno.swiggyResId) {
    updates['integrations.dyno.swiggy.pausedUntil'] = until;
  }
  if (restaurant.integrations.dyno.zomatoResId) {
    updates['integrations.dyno.zomato.pausedUntil'] = until;
  }

  if (Object.keys(updates).length > 0) {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: updates });
  }
}

export async function autoResumeAggregators(restaurantId) {
  const Restaurant = mongoose.model('Restaurant');
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant?.integrations?.dyno?.enabled) return;

  const updates = {};
  if (restaurant.integrations.dyno.swiggyResId) {
    updates['integrations.dyno.swiggy.pausedUntil'] = null;
  }
  if (restaurant.integrations.dyno.zomatoResId) {
    updates['integrations.dyno.zomato.pausedUntil'] = null;
  }

  if (Object.keys(updates).length > 0) {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: updates });
  }
}

export default { autoPauseAggregators, autoResumeAggregators };
