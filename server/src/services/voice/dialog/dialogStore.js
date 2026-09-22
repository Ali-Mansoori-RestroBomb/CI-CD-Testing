import OpenQuestion from '../../../models/OpenQuestion.js';

/**
 * Mongo-backed store for the dialog runner.
 *
 * The runner and the machine are deliberately storage-blind — they take a plain
 * object with these four methods — so the whole policy stays testable with an
 * array. This is the only place a question touches the database.
 */
export function createDialogStore(Model = OpenQuestion) {
  const toState = (doc) => ({
    id: doc.id,
    restaurantId: String(doc.restaurantId),
    askedOf: String(doc.askedOf),
    about: {
      orderId: doc.about?.orderId ? String(doc.about.orderId) : null,
      itemId: doc.about?.itemId ? String(doc.about.itemId) : null,
      stationName: doc.about?.stationName || null,
      itemIds: (doc.about?.itemIds || []).map(String),
      items: (doc.about?.items || []).map((i) => ({ name: i.name, qty: i.qty })),
      label: doc.about?.label || null,
    },
    expecting: doc.expecting,
    phase: doc.phase,
    asksUsed: doc.asksUsed,
    maxAsks: doc.maxAsks,
    nextAskAt: doc.nextAskAt ? new Date(doc.nextAskAt).getTime() : 0,
    escalateTo: doc.escalateTo ? String(doc.escalateTo) : null,
    baseGapSec: doc.baseGapSec,
    replyWindowSec: doc.replyWindowSec,
    replyOpenUntil: doc.replyOpenUntil ? new Date(doc.replyOpenUntil).getTime() : 0,
  });

  const OPEN = ['pending', 'asked'];

  return {
    /** Everything open and due. Bounded so one stuck store cannot starve the tick. */
    async findDue(nowMs) {
      const docs = await Model.find({
        phase: { $in: OPEN },
        nextAskAt: { $lte: new Date(nowMs) },
      }).limit(200).lean();
      return docs.map((d) => toState({ ...d, id: String(d._id) }));
    },

    /** The one question this person currently owes an answer to. */
    async findOpenFor(staffId) {
      const doc = await Model.findOne({ askedOf: staffId, phase: 'asked' })
        .sort({ nextAskAt: 1 })
        .lean();
      return doc ? toState({ ...doc, id: String(doc._id) }) : null;
    },

    async save(state) {
      await Model.updateOne(
        { _id: state.id },
        {
          $set: {
            phase: state.phase,
            asksUsed: state.asksUsed,
            nextAskAt: new Date(state.nextAskAt),
            replyOpenUntil: new Date(state.replyOpenUntil || 0),
          },
        },
      );
    },

    async create(state) {
      // Upsert on order + station (the consumer's stable `orderId:stationName`),
      // so a re-announced ticket cannot open a second question about it.
      await Model.updateOne(
        { restaurantId: state.restaurantId, 'about.orderId': state.about.orderId, 'about.stationName': state.about.stationName },
        {
          $setOnInsert: {
            restaurantId: state.restaurantId,
            askedOf: state.askedOf,
            about: state.about,
            expecting: state.expecting,
            phase: state.phase,
            asksUsed: state.asksUsed,
            maxAsks: state.maxAsks,
            nextAskAt: new Date(state.nextAskAt),
            escalateTo: state.escalateTo,
            baseGapSec: state.baseGapSec,
            replyWindowSec: state.replyWindowSec,
            replyOpenUntil: new Date(0),
          },
        },
        { upsert: true },
      );
    },
  };
}
