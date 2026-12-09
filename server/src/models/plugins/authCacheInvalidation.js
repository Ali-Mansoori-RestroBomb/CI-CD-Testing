/**
 * Keep services/authCache.js honest (PERF-005).
 *
 * sessionCacheInvalidation (Session): any write other than a pure lastActive
 * update flushes every cached session. The app revokes by tokenHash, userId,
 * restaurantId and group membership in a dozen places; flushing on all of them
 * means a revoked token is refused on its very next request.
 *
 * planCacheInvalidation (Restaurant): a write that touches `plan` (or can't be
 * inspected: replacements, pipelines, deletes) invalidates that restaurant's
 * cached plan — or every restaurant's when the filter doesn't name one. Writes
 * that don't touch `plan` (settings, print-agent heartbeats) leave it alone.
 *
 * POST hooks only: flushing before the write would let a read in between
 * re-cache the old value.
 */
import { flushSessions, invalidatePlan } from '../../services/authCache.js';

const QUERY_WRITES = ['updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany',
  'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete'];
const REPLACING_OR_DELETING = new Set(['replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete']);

/** Field paths an update document writes, or null if it can't be inspected. */
function updatedPaths(update) {
  if (!update || typeof update !== 'object' || Array.isArray(update)) return null;
  const paths = [];
  for (const [k, v] of Object.entries(update)) {
    if (k.startsWith('$')) {
      if (!v || typeof v !== 'object') return null;
      paths.push(...Object.keys(v));
    } else {
      paths.push(k);
    }
  }
  return paths;
}

// Mongoose's `timestamps` option adds updatedAt (and $setOnInsert.createdAt)
// to every update, so those ride along with a lastActive touch.
const TOUCH_PATHS = new Set(['lastActive', 'updatedAt', 'createdAt']);

function isOnlyLastActive(update) {
  const paths = updatedPaths(update);
  return !!paths && paths.includes('lastActive') && paths.every((p) => TOUCH_PATHS.has(p));
}

function touchesPlan(update) {
  const paths = updatedPaths(update);
  if (!paths) return true;
  return paths.some((p) => p === 'plan' || p.startsWith('plan.'));
}

function scalarId(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && (v._bsontype === 'ObjectId' || v._bsontype === 'ObjectID')) return v;
  return null;
}

export function sessionCacheInvalidation(schema) {
  schema.post('save', () => flushSessions());
  schema.post(QUERY_WRITES, { document: false, query: true }, function afterSessionWrite() {
    if (!REPLACING_OR_DELETING.has(this.op) && isOnlyLastActive(this.getUpdate?.())) return;
    flushSessions();
  });
  schema.post(['updateOne', 'deleteOne'], { document: true, query: false }, () => flushSessions());
  schema.post('insertMany', () => flushSessions());
  schema.post('bulkWrite', () => flushSessions());
}

export function planCacheInvalidation(schema) {
  schema.pre('save', function markPlanChange() {
    this.$locals.planChanged = this.isNew || this.isModified('plan');
  });
  schema.post('save', function afterRestaurantSave(doc) {
    if (doc.$locals?.planChanged) invalidatePlan(doc._id);
  });
  schema.post(QUERY_WRITES, { document: false, query: true }, function afterRestaurantWrite(result) {
    if (!REPLACING_OR_DELETING.has(this.op) && !touchesPlan(this.getUpdate?.())) return;
    const id = scalarId(result && typeof result === 'object' ? result._id : null)
      || scalarId(this.getFilter?.()?._id);
    invalidatePlan(id ?? null);
  });
  schema.post(['updateOne', 'deleteOne'], { document: true, query: false }, function afterDocWrite() {
    invalidatePlan(this._id);
  });
  schema.post('bulkWrite', () => invalidatePlan(null));
}
