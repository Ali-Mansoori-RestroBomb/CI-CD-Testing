import mongoose from 'mongoose';
import TableSession from '../models/TableSession.js';

export function touchSessionActivityById(sessionId) {
  if (!sessionId) return Promise.resolve(null);
  const id = mongoose.Types.ObjectId.isValid(sessionId) ? new mongoose.Types.ObjectId(sessionId) : null;
  if (!id) return Promise.resolve(null);
  return TableSession.updateOne(
    { _id: id, endedAt: null },
    { $set: { lastActivityAt: new Date() } }
  );
}
