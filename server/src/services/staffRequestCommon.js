import mongoose from 'mongoose';

/** Errors the controller maps straight to a response: { status, body }. */
export const fail = (status, error, extra = {}) => Object.assign(new Error(error), { status, body: { error, ...extra } });

export const oid = (v) => new mongoose.Types.ObjectId(String(v));

/** The shared rules for deciding a staff-app request (leave, advance): nobody decides their own, and only a waiting one. */
export function assertDecidable(req, actor) {
  if (String(req.staffId) === String(actor.id)) throw fail(403, 'Someone else has to decide your own request');
  if (req.status !== 'pending') throw fail(409, 'This request has already been decided');
}
