
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { getChefQueue } from '../services/kitchen/chefQueue.instance.js';

export async function getKitchenQueues(req, res, next) {
  try {
    const { restaurantId } = req.params;

    if (String(req.user?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const restaurant = await Restaurant.findById(restaurantId)
      .select('flags.posVoiceKitchenQueue')
      .lean();

    if (restaurant?.flags?.posVoiceKitchenQueue !== true) {
      return res.status(404).json({ error: 'Not found' });
    }

    // Kitchen staff can only access their own queue.
    const chefId = req.user.role === 'kitchen'
      ? String(req.user.id)
      : req.query.chefId || null;

    if (chefId && !mongoose.isValidObjectId(chefId)) {
      return res.status(400).json({ error: 'Invalid chefId' });
    }

    const queues = await getChefQueue().queuesFor(restaurantId, chefId);

    const staff = queues.length
      ? await Staff.find({
          _id: { $in: queues.map((queue) => queue.chefId) },
        }).select('name').lean()
      : [];

    const names = new Map(
      staff.map((member) => [String(member._id), member.name || null]),
    );

    return res.json({
      chefs: queues.map((queue) => ({
        ...queue,
        name: names.get(String(queue.chefId)) ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
}
