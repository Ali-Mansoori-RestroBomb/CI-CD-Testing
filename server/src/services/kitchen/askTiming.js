// server/src/services/kitchen/askTiming.js
import MenuItem from '../../models/MenuItem.js';
import OpenQuestion from '../../models/OpenQuestion.js';

/**
 * Chotu K2 (#175): the two database touches behind "keep time".
 *
 * A question is found the way the dialog store creates it — by restaurant,
 * order and station — and only while it is still `pending`. A question the
 * runner has already asked belongs to the dialog machine's re-ask schedule.
 */

const OID = /^[0-9a-f]{24}$/i;

export async function prepMinByIds(ids, Model = MenuItem) {
  const valid = [...new Set((ids || []).filter(Boolean).map(String).filter((id) => OID.test(id)))];
  if (!valid.length) return new Map();
  const rows = await Model.find({ _id: { $in: valid } }).select('prepTime').lean();
  return new Map(rows.map((r) => [String(r._id), r.prepTime]));
}

const pendingAsk = ({ restaurantId, orderId, stationName }) => ({
  restaurantId, 'about.orderId': orderId, 'about.stationName': stationName, phase: 'pending',
});

/** Punch time: later only — an existing later ask (a busy kitchen) stands. */
export async function pushAskNoEarlierThan(key, atMs, Model = OpenQuestion) {
  const at = new Date(atMs);
  const res = await Model.updateOne({ ...pendingAsk(key), nextAskAt: { $lt: at } }, { $max: { nextAskAt: at } });
  return res.modifiedCount === 1;
}

/** Promotion: the dish has actually started, so its own prep time is the truth. */
export async function setAskAt(key, atMs, Model = OpenQuestion) {
  const res = await Model.updateOne(pendingAsk(key), { $set: { nextAskAt: new Date(atMs) } });
  return res.modifiedCount === 1;
}
