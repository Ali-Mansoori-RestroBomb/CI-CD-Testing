// The one place the hub touches money, and it does so by IMPORTING the cloud's own
// function rather than reimplementing it.
//
// `computeSessionBill` is pure — no Mongoose, no I/O — and its own header says the
// totals "delegate to the pure computeBill primitive in shared/billingMath.js so cloud,
// relay (print agent), and client all produce byte-identical bills". This file is that
// relay. Nothing here re-derives GST, a discount cap or an offer: it assembles the
// SAME inputs the cloud assembles and hands them to the SAME function.
//
// That is deliberately different from "the hub computes nothing", and the distinction
// matters. The rule exists so a counter PC can never disagree with the cloud about what
// a customer owes. Importing the single implementation honours that rule; writing a
// second one on this side would break it, which is why the import path below reaches
// across into server/ rather than copying forty lines that would then drift.
//
// Before this, `GET /tables/:id/bill` hit the hub's 503 catch-all, so a captain
// settling a dine-in table during an outage saw no total at all and could not close the
// table. Counter and takeaway settles were unaffected — they never fetch this.
import { computeSessionBill } from '../../../server/src/services/sessionBill.service.js';
import { opToOrder } from './ops.js';

const asId = (v) => (v == null ? '' : String(v));

/** The cloud restricts a session bill to these; a counter sale is billed on its own. */
const SESSION_ORDER_TYPES = ['dine_in', 'room'];

/**
 * Orders punched on THIS hub against `tableId`, shaped like the Order docs
 * `computeSessionBill` reads.
 *
 * A punch that a later op settled or cancelled is dropped, using the same two-pass
 * read tableState.js uses, so the bill never depends on the order entries happen to
 * sit in the log.
 */
function hubOrdersForTable(entries, tableId, menuItems) {
  const all = Array.isArray(entries) ? entries : [];
  const retired = new Set();
  for (const e of all) {
    if (e?.drainedAt || !e?.targetOrderId) continue;
    if (e.opType === 'settle' || e.opType === 'cancel') {
      retired.add(String(e.targetOrderId).replace(/^hub-/, ''));
    }
  }

  const out = [];
  for (const e of all) {
    if (e?.drainedAt || e.opType !== 'create_order') continue;
    if (retired.has(e.clientOpId)) continue;
    if (asId(e.payload?.tableId) !== asId(tableId)) continue;
    const order = opToOrder(e, menuItems);
    // `subtotal`/`total` are what the punching device already computed and showed the
    // customer; they are echoed, never recalculated here. computeSessionBill reads the
    // ITEMS for its own totals, so these only feed subtotalSum/totalSum, which the
    // cloud likewise sums straight off the stored orders.
    const lines = Array.isArray(order.items) ? order.items : [];
    const raw = lines.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0);
    out.push({ ...order, subtotal: order.subtotal ?? raw, total: order.total ?? raw });
  }
  return out;
}

/**
 * Build `GET /restaurants/:rid/tables/:tableId/bill`.
 *
 * Shape is getTableBill's exactly, both branches of it — the `noSession` short form and
 * the full payload — because SettleSheet, BillManagementModal and TablesPage all read
 * this and the same React code runs against hub and cloud.
 *
 * Two things are honestly absent rather than guessed:
 *   - `loyalty` is always `{ enabled: false }`. Points live in a collection the
 *     snapshot does not carry, and inventing a balance would let a customer redeem
 *     points they do not have.
 *   - `orderCustomerHint` comes from the newest order's own customer fields, which is
 *     what the cloud's `latestForGuest` query returns.
 *
 * @param {object} snap    the stored snapshot
 * @param {Array}  entries the op-log's entries
 * @param {string} tableId the table being settled
 */
export function buildSessionBill(snap, entries, tableId) {
  const tables = Array.isArray(snap?.tables) ? snap.tables : [];
  const table = tables.find((t) => asId(t._id) === asId(tableId));
  if (!table) return { notFound: true };

  const menuItems = Array.isArray(snap?.menuItems) ? snap.menuItems : [];
  const sessions = Array.isArray(snap?.openSessions) ? snap.openSessions : [];
  const snapOrders = Array.isArray(snap?.openOrders) ? snap.openOrders : [];

  // A merged seating carries the SAME session on every linked table, so a bill asked
  // for on any of them must find it — the rule tableState.js already applies.
  const session = sessions.find((s) => asId(s.tableId) === asId(tableId)
    || (s.mergedTableIds || []).some((m) => asId(m) === asId(tableId))) || null;

  const fromSnapshot = session
    ? snapOrders.filter((o) => asId(o.sessionId) === asId(session._id)
      && o.status !== 'cancelled'
      && (!o.orderType || SESSION_ORDER_TYPES.includes(o.orderType)))
    : [];
  const fromHub = hubOrdersForTable(entries, tableId, menuItems);

  // Oldest first, as the cloud sorts them — the bill reads in the order things arrived.
  const orders = [...fromSnapshot, ...fromHub]
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));

  if (!session && orders.length === 0) {
    // getTableBill's own short form for a table with nothing on it.
    return {
      tableId: table._id,
      tableNumber: table.tableNumber,
      orders: [],
      subtotalSum: 0,
      totalSum: 0,
      noSession: true,
    };
  }

  const subtotalSum = orders.reduce((sum, o) => sum + (o.subtotal ?? 0), 0);
  const totalSum = orders.reduce((sum, o) => sum + (o.total ?? 0), 0);

  const gstRate = snap?.restaurant?.settings?.gstRatePercent;
  const billBreakdown = computeSessionBill(session, orders, gstRate);

  const latest = orders[orders.length - 1] || null;

  return {
    tableId: table._id,
    tableNumber: table.tableNumber,
    sessionId: session?._id ?? null,
    orders,
    subtotalSum,
    totalSum,
    grandTotal: billBreakdown.grandTotal,
    customerName: session?.customerName || '',
    customerPhone: session?.customerPhone || '',
    orderCustomerHint: latest?.customerName || latest?.customerPhone
      ? { customerName: latest.customerName || '', customerPhone: latest.customerPhone || '' }
      : null,
    manualDiscount: session?.manualDiscount || null,
    billBreakdown,
    gstBreakdown: {
      taxableValue: billBreakdown.taxableValue,
      cgstPercent: billBreakdown.cgstPercent,
      sgstPercent: billBreakdown.sgstPercent,
      cgstAmount: billBreakdown.cgstAmount,
      sgstAmount: billBreakdown.sgstAmount,
      totalTax: billBreakdown.totalTax,
      grandTotal: billBreakdown.grandTotal,
    },
    // Points live in a collection the snapshot does not carry. Saying "off" is honest;
    // inventing a balance would let a customer redeem points they may not have.
    loyalty: { enabled: false },
  };
}
