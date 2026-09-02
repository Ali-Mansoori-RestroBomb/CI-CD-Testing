// print-agent-desktop/src/hub/tableState.js

/**
 * The floor, as the hub knows it: the snapshot's running bills with the shift's own
 * punches folded on top.
 *
 * WHY THIS EXISTS. Plan 2A deferred `/orders/active-by-table` "until Plan 2B decides how
 * open sessions and unsettled orders reach the snapshot", and 2B never did — so the hub
 * answered its 503 catch-all, `useSpotMapData` fell through to `[]`, and the spot map
 * rendered ZERO spots. Dine-in could not be punched on the hub at all, at exactly the
 * store type the spec nominates as the pilot (Critical #4 of the final review).
 *
 * WHAT IT DOES NOT DO. It computes no prices, no totals from menu prices, no tax. Every
 * dish price and every order total was finished by the client that punched it; this only
 * ADDS UP totals that already exist, which is what the cloud's own
 * `getActiveOrdersByTable` does and what `withOfflineOrders` already does on the client.
 * A second implementation of billing on a counter PC is the one thing this design
 * refuses to have.
 *
 * The overlay mirrors `client/src/pages/owner/spotmap/useSpotMapData.js`'s
 * `withOfflineOrders` deliberately — a table's pre-outage running bill PLUS what has been
 * punched on the hub since. The two must not drift; that drift is the seam that produced
 * three separate defects in the previous plan.
 */

/** Order statuses the cloud treats as "still active" when picking a table's status. */
const ACTIVE_STATUSES = ['received', 'preparing', 'ready'];

/** The cloud's own default when a menu item carries no prepTime (order.controller.js). */
const DEFAULT_PREP_MINUTES = 10;

const asId = (v) => (v == null ? '' : String(v));

/**
 * Fold the op-log into per-table overlays.
 *
 * Only ops the hub has NOT yet drained are overlaid: once an op has reached the cloud,
 * the next snapshot sync carries that order as a real row on the session, and counting
 * it from both sides would double a table's bill. During an actual outage nothing
 * drains, so in the case this feature exists for every op is overlaid.
 */
function overlayFromOps(entries) {
  const all = entries || [];
  const settled = new Set();      // tables with a bill_done on the hub → free
  const closed = new Set();       // clientOpIds of punches later settled or cancelled
  const transfers = new Map();    // source tableId → target tableId

  // First pass: everything that CANCELS or MOVES a punch. Read before any punch is
  // folded so the fold never depends on the order the ops happen to sit in — a settle
  // that landed before its create was re-read, or a log replayed out of order, must not
  // leave a cancelled round on the bill.
  for (const e of all) {
    if (e?.drainedAt) continue;
    if (e.opType === 'bill_done' && e.tableId) {
      settled.add(asId(e.tableId));
    } else if ((e.opType === 'settle' || e.opType === 'cancel') && e.targetOrderId) {
      // `hub-<clientOpId>` is the id every screen on this hub knows a punch by (ops.js's
      // opToOrder); a settle from one of those screens targets exactly that.
      closed.add(String(e.targetOrderId).replace(/^hub-/, ''));
    } else if (e.opType === 'transfer_session' && e.tableId && e.targetTableId) {
      transfers.set(asId(e.tableId), asId(e.targetTableId));
    }
  }

  // Second pass: the punches that still stand.
  const byTable = new Map();      // tableId → { total, items, startedAt, clientOpIds }
  for (const e of all) {
    if (e?.drainedAt || e.opType !== 'create_order') continue;
    if (closed.has(e.clientOpId)) continue;
    const tid = asId(e.payload?.tableId);
    if (!tid) continue;           // a counter/takeaway punch belongs to no spot
    const cur = byTable.get(tid) || { total: 0, items: [], startedAt: e.clientTs, clientOpIds: [] };
    const lines = (e.payload?.items || []).map((it) => ({
      menuItemId: it.menuItemId,
      name: it.name,
      quantity: Number(it.quantity) || 1,
      price: Number(it.price) || 0,
    }));
    cur.total += lines.reduce((s, i) => s + i.price * i.quantity, 0);
    cur.items.push(...lines);
    cur.clientOpIds.push(e.clientOpId);
    if (e.clientTs && new Date(e.clientTs) < new Date(cur.startedAt)) cur.startedAt = e.clientTs;
    byTable.set(tid, cur);
  }

  for (const [src, tgt] of transfers) {
    const s = byTable.get(src);
    if (!s) continue;
    const t = byTable.get(tgt) || { total: 0, items: [], startedAt: s.startedAt, clientOpIds: [] };
    t.total += s.total;
    t.items.push(...s.items);
    t.clientOpIds.push(...s.clientOpIds);
    byTable.set(tgt, t);
    byTable.delete(src);
  }

  return { byTable, settled };
}

/**
 * Build the `/orders/active-by-table` response.
 *
 * The response shape is `getActiveOrdersByTable`'s exactly —
 * `{ tables, requireTableOccupancy, waitingCount, waitlist }` with `tables` a bare
 * array — because the same React code runs against the hub and the cloud.
 *
 * Two fields the cloud computes are honestly absent rather than guessed at:
 *   - `waitlist` / `waitingCount` — the waitlist is not in the snapshot, and its
 *     estimates need 30 days of session history. Empty, which is what the cloud sends
 *     for a shop with nobody waiting.
 *   - `returningGuest`, `expectedFreeAt`, `estimatedMinutesUntilFree` — all need data
 *     (the customer collection, a learned dining average) the snapshot does not carry.
 *     The spot map reads none of them; `SpotGrid` colours a tile from `status`,
 *     `sessionStartedAt` and `prepMinutes`, all of which are here.
 *
 * @param {object} snap the stored snapshot
 * @param {Array} entries the op-log's entries
 */
export function buildActiveByTable(snap, entries) {
  const tables = Array.isArray(snap?.tables) ? snap.tables : [];
  const openSessions = Array.isArray(snap?.openSessions) ? snap.openSessions : [];
  const openOrders = Array.isArray(snap?.openOrders) ? snap.openOrders : [];

  // A table may carry more than one open session (the historical find-then-create race
  // the cloud still aggregates across), and a merged seating shows the SAME session on
  // every linked table — both handled here the way the cloud handles them.
  const sessionsByTable = new Map();
  const push = (key, s) => {
    const k = asId(key);
    if (!sessionsByTable.has(k)) sessionsByTable.set(k, []);
    sessionsByTable.get(k).push(s);
  };
  for (const s of openSessions) {
    push(s.tableId, s);
    for (const mid of (s.mergedTableIds || [])) push(mid, s);
  }

  const ordersBySession = new Map();
  for (const o of openOrders) {
    const k = asId(o.sessionId);
    if (!ordersBySession.has(k)) ordersBySession.set(k, []);
    ordersBySession.get(k).push(o);
  }

  const prepById = new Map();
  for (const m of (snap?.menuItems || [])) {
    const id = m?._id ?? m?.id;
    if (id != null) prepById.set(String(id), Number(m.prepTime) || DEFAULT_PREP_MINUTES);
  }

  const numberByTableId = new Map(tables.map((t) => [asId(t._id), t.tableNumber]));
  const { byTable, settled } = overlayFromOps(entries);

  const out = tables.map((table) => {
    const tid = asId(table._id);
    const base = {
      tableId: table._id,
      tableNumber: table.tableNumber,
      label: table.label,
      capacity: table.capacity ?? 4,
      orderingEnabled: table.orderingEnabled !== false,
      tableType: table.tableType || 'dine_in',
      floorOrWing: table.floorOrWing,
      isAc: !!table.isAc,
      status: 'free',
      orderId: null,
      orderNumber: null,
      hasOpenSession: false,
      runningTotal: 0,
      prepMinutes: 0,
    };

    // A bill settled on the hub frees the spot outright, snapshot session and all: the
    // op-log is newer than the snapshot, and this is the same optimistic rule
    // `withOfflineOrders` applies on the client.
    if (settled.has(tid)) return base;

    const sessions = sessionsByTable.get(tid) || [];
    let tile = base;

    if (sessions.length) {
      const orders = sessions
        .flatMap((s) => ordersBySession.get(asId(s._id)) || [])
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      const latestOrder = orders[0] || null;
      const activeOrder = orders.find((o) => ACTIVE_STATUSES.includes(o.status)) || null;
      const live = orders.filter((o) => o.status !== 'cancelled');
      const runningTotal = live.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
      const prepMinutes = live.reduce(
        (sum, o) => sum + (o.items || []).reduce((s, it) => s + (prepById.get(asId(it.menuItemId)) || 0), 0),
        0,
      );
      let status = activeOrder ? activeOrder.status : 'pending_bill';
      if (latestOrder?.status === 'pending_approval') status = 'pending_captain';

      const primary = latestOrder?.sessionId
        ? (sessions.find((s) => asId(s._id) === asId(latestOrder.sessionId)) ?? sessions[0])
        : sessions.reduce((a, b) => (new Date(a.startedAt) > new Date(b.startedAt) ? a : b));

      tile = {
        ...base,
        status,
        orderId: latestOrder?._id ?? null,
        orderNumber: latestOrder?.orderNumber ?? null,
        hasOpenSession: true,
        billRequested: !!primary.billRequestedAt,
        ...(primary.billRequestedAt ? { billRequestedAt: primary.billRequestedAt } : {}),
        sessionPaymentStatus: primary.paymentStatus === 'paid' ? 'paid' : 'unpaid',
        customerName: latestOrder?.customerName || null,
        runningTotal: Math.round(runningTotal * 100) / 100,
        prepMinutes,
        hasManualDiscount: primary.manualDiscountAmount != null,
        manualDiscountAmount: primary.manualDiscountAmount ?? null,
        sessionStartedAt: primary.startedAt,
      };

      const groupIds = [primary.tableId, ...(primary.mergedTableIds || [])]
        .map(asId)
        .filter((id) => id !== tid);
      if ((primary.mergedTableIds || []).length > 0) {
        tile.mergedWith = groupIds.map((id) => numberByTableId.get(id)).filter((n) => n != null);
      }
    }

    const punched = byTable.get(tid);
    if (!punched) return tile;

    const isFree = !tile.status || tile.status === 'free';
    return {
      ...tile,
      status: isFree ? 'received' : tile.status,
      runningTotal: Math.round(((Number(tile.runningTotal) || 0) + punched.total) * 100) / 100,
      // Per LINE, not per unit — deliberately the cloud's own arithmetic
      // (getActiveOrdersByTable sums `prepMap.get(item.menuItemId)` over items with no
      // quantity factor). The number only feeds the tile's overdue threshold, and the
      // two must agree or a spot changes colour the moment connectivity returns.
      prepMinutes: (Number(tile.prepMinutes) || 0)
        + punched.items.reduce((s, it) => s + (prepById.get(asId(it.menuItemId)) || 0), 0),
      items: [...(Array.isArray(tile.items) ? tile.items : []), ...punched.items],
      sessionStartedAt: tile.sessionStartedAt || punched.startedAt,
      // Deliberately NOT `offlinePending`, which on the client means "sitting in THIS
      // device's own outbox, seen by nobody else". A punch the hub holds is the
      // opposite of that — it is durable and every screen on the LAN has it. Same
      // vocabulary `opToOrder` uses for the same state.
      _hubPending: true,
      _hubClientOpIds: punched.clientOpIds,
    };
  });

  return {
    tables: out,
    requireTableOccupancy: !!snap?.restaurant?.settings?.requireTableOccupancy,
    waitingCount: 0,
    waitlist: [],
  };
}
