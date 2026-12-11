import ChefQueueEntry from '../../models/ChefQueueEntry.js';

/**
 * Mongo store for chefQueue.js — the only place a queue entry touches the
 * database. The two unique indexes on ChefQueueEntry do the real work: a
 * duplicate insert and a second in_progress both come back as E11000, which
 * this turns into the plain answers the rules expect.
 */
const OPEN = ['waiting', 'in_progress'];
const isDup = (err) => err?.code === 11000;

// K2 (#175): only real menu item ids are stored. A ticket line can fall back to
// its own _id or a test fixture string; casting one must never fail the insert.
const OID = /^[0-9a-f]{24}$/i;

const toEntry = (d) => (d ? {
  id: String(d._id),
  restaurantId: String(d.restaurantId),
  chefId: String(d.chefId),
  orderId: String(d.orderId),
  stationName: d.stationName,
  items: (d.items || []).map((i) => ({ name: i.name, qty: i.qty })),
  itemIds: (d.itemIds || []).map(String),
  label: d.label ?? null,
  state: d.state,
  seq: d.seq,
  enqueuedAt: d.enqueuedAt ?? null,
  startedAt: d.startedAt ?? null,
  pausedAt: d.pausedAt ?? null,
  closedAt: d.closedAt ?? null,
} : null);

export function createChefQueueStore(Model = ChefQueueEntry) {
  return {
    async insertWaiting(e) {
      const doc = { ...e, itemIds: (e.itemIds || []).map(String).filter((id) => OID.test(id)) };
      try {
        const res = await Model.updateOne(
          { restaurantId: doc.restaurantId, orderId: doc.orderId, stationName: doc.stationName },
          { $setOnInsert: { ...doc, state: 'waiting', startedAt: null, closedAt: null } },
          { upsert: true },
        );
        return res.upsertedCount === 1;
      } catch (err) {
        if (isDup(err)) return false; // two announces raced the upsert
        throw err;
      }
    },

    async findInProgress(restaurantId, chefId) {
      return toEntry(await Model.findOne({ restaurantId, chefId, state: 'in_progress' }).lean());
    },

    async findFirstWaiting(restaurantId, chefId) {
      return toEntry(await Model.findOne({ restaurantId, chefId, state: 'waiting' }).sort({ seq: 1, _id: 1 }).lean());
    },

    async markInProgress(id, startedAt) {
      try {
        const res = await Model.updateOne({ _id: id, state: 'waiting' }, { $set: { state: 'in_progress', startedAt } });
        return res.matchedCount ? 'ok' : 'gone';
      } catch (err) {
        if (isDup(err)) return 'taken';
        throw err;
      }
    },
async pauseOne({ orderId, stationName }, pausedAt) {
  return toEntry(await Model.findOneAndUpdate(
    {
      orderId,
      stationName,
      state: 'in_progress',
      pausedAt: null,
    },
    { $set: { pausedAt } },
    { new: true },
  ).lean());
},

async resumeOne({ orderId, stationName }) {
  return toEntry(await Model.findOneAndUpdate(
    {
      orderId,
      stationName,
      state: 'in_progress',
      pausedAt: { $ne: null },
    },
    { $set: { pausedAt: null } },
    { new: true },
  ).lean());
},

    async closeOne({ orderId, stationName }, outcome, closedAt) {
      return toEntry(await Model.findOneAndUpdate(
        { orderId, stationName, state: { $in: OPEN } },
        { $set: { state: outcome, closedAt } },
        { new: true },
      ).lean());
    },

    async closeAllForOrder(orderId, outcome, closedAt) {
      const open = await Model.find({ orderId, state: { $in: OPEN } }).select('_id restaurantId chefId').lean();
      if (!open.length) return [];
      await Model.updateMany(
        { _id: { $in: open.map((d) => d._id) }, state: { $in: OPEN } },
        { $set: { state: outcome, closedAt } },
      );
      return open.map((d) => ({ restaurantId: String(d.restaurantId), chefId: String(d.chefId) }));
    },

    async listOpen(restaurantId, chefId = null) {
      const q = { restaurantId, state: { $in: OPEN } };
      if (chefId) q.chefId = chefId;
      return (await Model.find(q).sort({ seq: 1, _id: 1 }).lean()).map(toEntry);
    },
  };
}
