import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { getChefQueue } from '../services/kitchen/chefQueue.instance.js';

async function getEnabledQueue(req, res) {
  const { restaurantId } = req.params;

  if (String(req.user?.restaurantId) !== String(restaurantId)) {
    res.status(403).json({ error: 'Forbidden' });
    return null;
  }

  const restaurant = await Restaurant.findById(restaurantId)
    .select('flags.posVoiceKitchenQueue')
    .lean();

  if (restaurant?.flags?.posVoiceKitchenQueue !== true) {
    res.status(404).json({ error: 'Not found' });
    return null;
  }

  return { restaurantId, chefId: String(req.user.id) };
}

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

export async function kitchenVoiceAction(req, res, next) {
  try {
    const context = await getEnabledQueue(req, res);
    if (!context) return;

    if (req.user.role !== 'kitchen') {
      return res.status(403).json({ error: 'Kitchen staff only' });
    }

    const { action } = req.body || {};
    const queue = getChefQueue();
    const current = await queue.queueFor(
      context.restaurantId,
      context.chefId,
    );

    if (!current.inProgress) {
      return res.status(409).json({ error: 'No active kitchen ticket' });
    }

    const ticket = current.inProgress;
    const args = {
      orderId: ticket.orderId,
      stationName: ticket.stationName,
    };

    let success = false;

    if (action === 'pause') {
      success = await queue.pauseStation(args);
    } else if (action === 'resume') {
      success = await queue.resumeStation(args);
    } else if (action === 'skip') {
      success = await queue.skipStation(args);
    } else if (action === 'done') {
      success = await queue.closeStation(args, 'done');
    } else {
      return res.status(400).json({ error: 'Unsupported kitchen action' });
    }

    if (!success) {
      return res.status(409).json({ error: 'Kitchen ticket could not be updated' });
    }

    const updated = await queue.queueFor(
      context.restaurantId,
      context.chefId,
    );

  return res.json({
    success: true,
    action,
    completedTicket: action === 'done' ? ticket : null,
    queue: updated,
  });
  } catch (err) {
    next(err);
  }
}