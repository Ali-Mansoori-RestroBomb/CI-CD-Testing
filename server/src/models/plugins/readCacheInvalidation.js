/**
 * Invalidate shared board reads (services/readCoalescer.js) on every write.
 *
 * Applied to the models the coalesced endpoints read: Order, TableSession,
 * Table, WaitlistEntry. Every hook is a POST hook — bumping before the write
 * would let a read computed in between be cached under the new version with
 * the old data.
 *
 * The restaurant comes from the saved/returned document when there is one,
 * else from the query filter's `restaurantId`. A write that names neither
 * (e.g. `Order.updateOne({ _id })`, `bulkWrite`) bumps every restaurant:
 * correct, just a lower hit rate.
 */
import { bumpRestaurant, bumpAll } from '../../services/readCoalescer.js';

function isScalarId(v) {
  if (v == null) return false;
  if (typeof v === 'string') return true;
  // ObjectId (bson) — not an operator object like { $in: [...] }.
  return typeof v === 'object' && (v._bsontype === 'ObjectId' || v._bsontype === 'ObjectID');
}

function bumpFor(doc, filter) {
  const fromDoc = doc && typeof doc === 'object' ? doc.restaurantId : undefined;
  if (isScalarId(fromDoc)) return bumpRestaurant(fromDoc);
  const fromFilter = filter?.restaurantId;
  if (isScalarId(fromFilter)) return bumpRestaurant(fromFilter);
  return bumpAll();
}

const QUERY_WRITES = [
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
];

export default function readCacheInvalidation(schema) {
  schema.post('save', function afterSave(doc) {
    bumpFor(doc);
  });

  // Query middleware: Model.updateOne(...), Model.findOneAndUpdate(...), etc.
  schema.post(QUERY_WRITES, { document: false, query: true }, function afterQueryWrite(result) {
    // findOneAnd* resolve to the document; the update/delete ops to a result summary.
    const doc = result && typeof result === 'object' && 'restaurantId' in result ? result : null;
    bumpFor(doc, this.getFilter?.());
  });

  // Document middleware: doc.updateOne(...), doc.deleteOne().
  schema.post(['updateOne', 'deleteOne'], { document: true, query: false }, function afterDocWrite() {
    bumpFor(this);
  });

  schema.post('insertMany', function afterInsertMany(docs) {
    const list = Array.isArray(docs) ? docs : [docs];
    const rids = new Set(list.map((d) => d?.restaurantId).filter(isScalarId).map(String));
    if (rids.size === 0) return bumpAll();
    for (const rid of rids) bumpRestaurant(rid);
  });

  // The ops aren't visible in a post hook; these are rare (table merge, session totals).
  schema.post('bulkWrite', function afterBulkWrite() {
    bumpAll();
  });
}
