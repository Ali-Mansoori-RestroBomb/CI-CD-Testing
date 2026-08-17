import mongoose from 'mongoose';

/**
 * Is this value a real Mongo id?
 *
 * Deliberately NOT `mongoose.Types.ObjectId.isValid`, which has meant different
 * things across mongoose majors: it has accepted ANY 12-character string. Both
 * call sites feed the result into `new mongoose.Types.ObjectId(...)` or an
 * ObjectId-typed path, and a principal is no longer always a user — a paired
 * kitchen screen (deviceAuth.middleware.js) is identified by `kds:<deviceId>`.
 * A 12-character one such as `kds:kitchen1` would either be cast into a
 * meaningless id and filed against a user who does not exist, or throw inside a
 * caller that swallows it. A stringified `_id` is 24 hex characters, and nothing
 * else is.
 *
 * @param {unknown} v
 * @returns {boolean}
 */
export function isMongoId(v) {
  return v instanceof mongoose.Types.ObjectId || /^[0-9a-f]{24}$/i.test(String(v ?? ''));
}
