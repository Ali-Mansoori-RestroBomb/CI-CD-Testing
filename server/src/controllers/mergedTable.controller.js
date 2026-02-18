import MergedTable from '../models/MergedTable.js';
import Table from '../models/Table.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/** List merged table groups for the restaurant. */
export async function list(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const groups = await MergedTable.find({ restaurantId })
      .sort({ createdAt: 1 })
      .lean();
    res.json(groups);
  } catch (err) {
    next(err);
  }
}

/** Create a merged table group. tableIds must belong to restaurant. combinedCapacity defaults to sum of table capacities. */
export async function create(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableIds: rawTableIds, label, combinedCapacity: bodyCapacity } = req.body || {};
    const tableIds = Array.isArray(rawTableIds) ? rawTableIds : [];
    if (tableIds.length < 2) {
      return res.status(400).json({ error: 'At least two tables required to merge' });
    }

    const tables = await Table.find({ _id: { $in: tableIds }, restaurantId })
      .select('_id capacity')
      .lean();
    if (tables.length !== tableIds.length) {
      return res.status(400).json({ error: 'All table IDs must belong to this restaurant' });
    }

    const sumCapacity = tables.reduce((s, t) => s + (t.capacity ?? 4), 0);
    const combinedCapacity =
      bodyCapacity != null ? Math.max(1, Math.min(999, Number(bodyCapacity) || sumCapacity)) : sumCapacity;

    const group = await MergedTable.create({
      restaurantId,
      tableIds,
      label: label != null ? String(label).trim().slice(0, 100) : undefined,
      combinedCapacity,
    });
    res.status(201).json(group);
  } catch (err) {
    next(err);
  }
}

/** Update a merged table group. */
export async function update(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { groupId } = req.params;
    const { tableIds: rawTableIds, label, combinedCapacity: bodyCapacity } = req.body || {};

    const existing = await MergedTable.findOne({ _id: groupId, restaurantId });
    if (!existing) {
      return res.status(404).json({ error: 'Merged table group not found' });
    }

    const update = {};
    if (rawTableIds !== undefined) {
      const tableIds = Array.isArray(rawTableIds) ? rawTableIds : [];
      if (tableIds.length < 2) {
        return res.status(400).json({ error: 'At least two tables required to merge' });
      }
      const tables = await Table.find({ _id: { $in: tableIds }, restaurantId })
        .select('_id capacity')
        .lean();
      if (tables.length !== tableIds.length) {
        return res.status(400).json({ error: 'All table IDs must belong to this restaurant' });
      }
      update.tableIds = tableIds;
      const sumCapacity = tables.reduce((s, t) => s + (t.capacity ?? 4), 0);
      update.combinedCapacity = bodyCapacity != null ? Math.max(1, Math.min(999, Number(bodyCapacity) || sumCapacity)) : sumCapacity;
    }
    if (label !== undefined) {
      update.label = label != null ? String(label).trim().slice(0, 100) : undefined;
    }
    if (bodyCapacity != null) {
      update.combinedCapacity = Math.max(1, Math.min(999, Number(bodyCapacity) || existing.combinedCapacity));
    }

    const group = await MergedTable.findByIdAndUpdate(
      groupId,
      { $set: update },
      { new: true }
    ).lean();
    res.json(group);
  } catch (err) {
    next(err);
  }
}

/** Delete a merged table group. */
export async function remove(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { groupId } = req.params;
    const deleted = await MergedTable.findOneAndDelete({ _id: groupId, restaurantId });
    if (!deleted) {
      return res.status(404).json({ error: 'Merged table group not found' });
    }
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
