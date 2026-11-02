// server/src/controllers/kitchenQueue.controller.js
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { getChefQueue } from '../services/kitchen/chefQueue.instance.js';

/**
 * Chotu K1 (#174): every chef's work queue — what is in progress, what waits.
 * Read-only. 404 while the store's flag is off, so a dark feature has no
 * surface at all.
 */
export async function getKitchenQueues(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const r = await Restaurant.findById(restaurantId).select('flags.posVoiceKitchenQueue').lean();
    if (r?.flags?.posVoiceKitchenQueue !== true) return res.status(404).json({ error: 'Not found' });

    const { chefId } = req.query;
    if (chefId != null && (typeof chefId !== 'string' || !mongoose.isValidObjectId(chefId))) {
      return res.status(400).json({ error: 'Invalid chefId' });
    }

    const queues = await getChefQueue().queuesFor(restaurantId, chefId || null);
    const staff = queues.length
      ? await Staff.find({ _id: { $in: queues.map((q) => q.chefId) } }).select('name').lean()
      : [];
    const names = new Map(staff.map((s) => [String(s._id), s.name || null]));
    res.json({ chefs: queues.map((q) => ({ ...q, name: names.get(q.chefId) ?? null })) });
  } catch (err) {
    next(err);
  }
}
