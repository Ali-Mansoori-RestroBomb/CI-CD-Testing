/**
 * Split sales by seating zone — AC vs Non-AC (#1, Bestie Toastie).
 *
 * The owner wants to compare revenue and covers between the air-conditioned
 * section and the open section, to staff and price them separately.
 *
 * Zone comes from `Table.isAc`, resolved through `Order.tableId`. Two consequences
 * worth knowing:
 *
 *  - Orders with no table — counter, takeaway, delivery, aggregator — belong to
 *    NEITHER zone. They are reported separately as `unzoned` rather than being
 *    folded into Non-AC, which would quietly inflate it and make the comparison
 *    the owner actually asked for meaningless.
 *
 *  - Zone is resolved at read time, so re-flagging a table as AC also re-labels
 *    its past orders. Acceptable for a seating-mix report, and it means the
 *    feature works on all historical data with no migration; but it is not a
 *    historical ledger.
 */

export const ZONE_AC = 'ac';
export const ZONE_NON_AC = 'non_ac';
export const ZONE_UNZONED = 'unzoned';

/** Empty bucket — used so every zone key is always present in the response. */
function emptyBucket() {
  return { orders: 0, revenue: 0, covers: 0 };
}

export function emptyZoneSplit() {
  return { [ZONE_AC]: emptyBucket(), [ZONE_NON_AC]: emptyBucket(), [ZONE_UNZONED]: emptyBucket() };
}

/**
 * Classify one order.
 * @param {object} order            needs tableId
 * @param {Set<string>} acTableIds  ids of tables flagged isAc
 * @param {Set<string>} allTableIds ids of every table (to tell "no table" from "unknown table")
 */
export function zoneOf(order, acTableIds, allTableIds) {
  const id = order?.tableId ? String(order.tableId) : null;
  if (!id) return ZONE_UNZONED;
  if (acTableIds?.has(id)) return ZONE_AC;
  // A table that exists and is not flagged AC is genuinely Non-AC. A tableId we
  // cannot resolve (deleted table) is unzoned rather than silently Non-AC.
  if (allTableIds && !allTableIds.has(id)) return ZONE_UNZONED;
  return ZONE_NON_AC;
}

/**
 * Aggregate orders into zone buckets.
 *
 * @param {object[]} orders        { tableId, total, _billKey?, tableSessionId? }
 * @param {Set<string>} acTableIds
 * @param {Set<string>} allTableIds
 * @param {Map<string, number>} [coversBySession] tableSessionId -> partySize
 */
export function splitByZone(orders, acTableIds, allTableIds, coversBySession) {
  const out = emptyZoneSplit();
  // Dine-in rounds share a TableSession; counting each round would overstate both
  // bills and covers, so collapse on the bill key and count each session once.
  const seenBills = new Set();
  const seenSessions = new Set();

  for (const o of orders || []) {
    const zone = zoneOf(o, acTableIds, allTableIds);
    const bucket = out[zone];

    const billKey = o._billKey ? String(o._billKey) : String(o._id ?? Math.random());
    if (!seenBills.has(billKey)) {
      seenBills.add(billKey);
      bucket.orders += 1;
    }
    bucket.revenue += Number(o.total) || 0;

    const sess = o.tableSessionId ? String(o.tableSessionId) : null;
    if (sess && !seenSessions.has(sess)) {
      seenSessions.add(sess);
      bucket.covers += Number(coversBySession?.get(sess)) || 0;
    }
  }

  // Round money once at the end — summing floats first avoids compounding error.
  for (const k of Object.keys(out)) out[k].revenue = Math.round(out[k].revenue * 100) / 100;
  return out;
}
