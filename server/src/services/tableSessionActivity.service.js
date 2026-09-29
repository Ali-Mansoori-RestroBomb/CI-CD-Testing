import mongoose from 'mongoose';
import TableSession from '../models/TableSession.js';

/**
 * @param {*} sessionId
 * @param {*} [restaurantId] the session's own restaurantId. Optional; when given
 *   it is added to the filter so the shared-read cache (services/readCoalescer.js)
 *   invalidates only this restaurant instead of every one. Pass the value off the
 *   loaded session document, never an unchecked request value.
 */
export function touchSessionActivityById(sessionId, restaurantId) {
  if (!sessionId) return Promise.resolve(null);
  const id = mongoose.Types.ObjectId.isValid(sessionId) ? new mongoose.Types.ObjectId(sessionId) : null;
  if (!id) return Promise.resolve(null);
  return TableSession.updateOne(
    { _id: id, endedAt: null, ...(restaurantId ? { restaurantId } : {}) },
    { $set: { lastActivityAt: new Date() } }
  );
}
