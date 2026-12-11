import Table from '../../models/Table.js';
import TableSession from '../../models/TableSession.js';
import Order from '../../models/Order.js';
import { makeTableTab, tabTotal, DEAD_ORDER_STATUSES } from './tableTab.js';

/**
 * Mongo half of tableTab.js. A table's bill is its OPEN session (endedAt: null — the
 * same lookup the order controller uses), matched by tableId or a merged table, and the
 * live orders on it.
 */
const liveOrders = (restaurantId, sessionIds) =>
  Order.find({ restaurantId, sessionId: { $in: sessionIds }, status: { $nin: DEAD_ORDER_STATUSES } })
    .select('sessionId items.name items.quantity items.voided total subtotal').lean();

async function loadTab(restaurantId, tableNumber) {
  // A spoken table number is a dine-in table; never the counter pseudo-table.
  const table = await Table.findOne({ restaurantId, tableNumber, isActive: true, tableType: { $ne: 'counter' } })
    .sort({ tableType: 1 }).select('_id').lean();
  if (!table) return { found: false, open: false, orders: [] };
  const session = await TableSession.findOne({
    restaurantId, endedAt: null, $or: [{ tableId: table._id }, { mergedTableIds: table._id }],
  }).select('_id').lean();
  if (!session) return { found: true, open: false, orders: [] };
  return { found: true, open: true, orders: await liveOrders(restaurantId, [session._id]) };
}

async function loadFloor(restaurantId) {
  const sessions = await TableSession.find({ restaurantId, endedAt: null }).select('_id tableId').lean();
  if (!sessions.length) return [];
  const [tables, orders] = await Promise.all([
    Table.find({ _id: { $in: sessions.map((s) => s.tableId) }, tableType: { $ne: 'counter' } })
      .select('_id tableNumber').lean(),
    liveOrders(restaurantId, sessions.map((s) => s._id)),
  ]);
  const numberOf = new Map(tables.map((t) => [String(t._id), t.tableNumber]));
  return sessions
    .filter((s) => numberOf.has(String(s.tableId)))
    .map((s) => {
      const mine = orders.filter((o) => String(o.sessionId) === String(s._id));
      return { tableNumber: numberOf.get(String(s.tableId)), total: tabTotal(mine), orders: mine.length };
    })
    // A table opened but nothing ordered yet is not part of the running bill.
    .filter((t) => t.orders > 0);
}

export const tableTab = makeTableTab({ loadTab, loadFloor });
