import mongoose from 'mongoose';
import Table from '../models/Table.js';
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import TableSession from '../models/TableSession.js';
import WaitlistEntry from '../models/WaitlistEntry.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { generateTableToken, getQrUrlForToken, generateQRPdf, generateSingleTableQRPdf, generateWaitlistCounterQRPdf } from '../services/qr.service.js';
import { generateInvoicePdf } from '../services/invoice.service.js';
import { sendInvoiceEmail } from '../services/email.service.js';
import { buildEscPosSessionInvoice, buildEscPosTableTransfer, queuePrintJob, PRINT_RESTAURANT_FIELDS, PRINT_ORDER_FIELDS } from '../services/printer.service.js';
import { areaPrintersFor } from '../utils/areaPrinters.js';
import { BILL_KEY } from '../utils/printerRoles.js';
import { sendEbillWhatsApp } from '../services/whatsapp/ebillDelivery.js';
import { setConsent } from '../services/whatsapp/consent.service.js';
import { isValidPhone, isValidCustomerName, normalizePhone } from '../utils/phone.js';
import { getTableLimit, hasPlanFeature } from '../config/plans.js';
import {
  computeSessionBill,
  cappedOfferDiscountForOrder,
  recomputeOrderMoneyFields,
  isManualDiscountReason,
  isItemAdjustmentReason,
  ordersRawSubtotal,
  orderRawSubtotal,
  distributeSessionTotals,
  allocateByWeight,
  isItemVoided,
} from '../services/sessionBill.service.js';
import { enrichOrderPayloadWithQueuePosition } from '../services/queuePosition.service.js';
import { resyncSessionOrderTotals } from '../services/sessionTotals.service.js';
import { isValidGstin } from '../utils/gstin.js';
import {
  resolveCustomer as loyaltyResolveCustomer,
  creditLoyaltyPoints,
  previewRedeem,
  commitRedeem,
} from '../services/loyalty.service.js';
import { resolveAppliedOffer } from '../services/offer.service.js';
import { recordRedemption } from '../services/offerRedemption.service.js';
import Offer from '../models/Offer.js';
import { resolveByRef } from '../services/notification.service.js';
import { upsertCustomerContact } from '../services/customerContact.service.js';
import { recordOrderAudit } from '../services/orderAudit.service.js';
import { repriceOrderLinesForZone } from '../services/zoneReprice.service.js';
import { staffRoom, emitToBoards } from '../sockets/rooms.js';

const SESSION_ORDER_TYPES = ['dine_in', 'counter'];
const SPLIT_PAYMENT_METHODS = ['cash', 'upi', 'card', 'online', 'manual'];

function normalizeBillPaymentSplits(body, grandTotal) {
  const TOL = 0.02;
  const gt = Math.round(Number(grandTotal) * 100) / 100;
  if (!Number.isFinite(gt) || gt < 0) {
    const err = new Error('Invalid bill total');
    err.status = 400;
    throw err;
  }
  if (gt < TOL) {
    const paymentMethod = SPLIT_PAYMENT_METHODS.includes(body?.paymentMethod) ? body.paymentMethod : 'cash';
    return [{ method: paymentMethod, amount: 0 }];
  }
  if (Array.isArray(body?.paymentSplits) && body.paymentSplits.length > 0) {
    const rows = [];
    for (const row of body.paymentSplits) {
      const method = row?.method;
      const amount = Math.round(Number(row?.amount) * 100) / 100;
      if (!SPLIT_PAYMENT_METHODS.includes(method)) {
        const err = new Error(`Invalid payment method: ${method || 'missing'}`);
        err.status = 400;
        throw err;
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        const err = new Error('Each split amount must be a positive number');
        err.status = 400;
        throw err;
      }
      rows.push({ method, amount });
    }
    const sum = Math.round(rows.reduce((a, r) => a + r.amount, 0) * 100) / 100;
    if (Math.abs(sum - gt) > TOL) {
      const err = new Error(
        `Split amounts (₹${sum.toFixed(2)}) must equal bill total (₹${gt.toFixed(2)})`
      );
      err.status = 400;
      throw err;
    }
    return rows;
  }
  const paymentMethod = SPLIT_PAYMENT_METHODS.includes(body?.paymentMethod) ? body.paymentMethod : 'manual';
  return [{ method: paymentMethod, amount: gt }];
}

async function emitBillOrderUpdated(io, restaurantId, orderDoc) {
  if (!io || !orderDoc) return;
  const payload = await enrichOrderPayloadWithQueuePosition(orderDoc);
  emitToBoards(io, restaurantId, 'order:updated', payload);
  const oid = orderDoc._id?.toString?.();
  if (oid) {
    io.of('/customer').to(`order:${oid}`).emit('order:updated', payload);
  }
}

function emitSessionBillUpdated(io, restaurantId, tableId) {
  if (!io) return;
  io.of('/customer').to(`table:${restaurantId}:${tableId}`).emit('session:bill_updated', { tableId: String(tableId) });
}

/** Load restaurant and ensure it has a slug (backfill from name if missing). Returns { name, slug, ... } with slug set. */
async function getRestaurantWithSlug(restaurantId, select = 'name slug') {
  const restaurant = await Restaurant.findById(restaurantId).select(select).lean();
  if (!restaurant) return null;
  let slug = restaurant.slug;
  if (!slug || !String(slug).trim()) {
    const baseSlug = slugify(restaurant.name || 'restaurant') || 'restaurant';
    slug = await ensureUniqueSlug(baseSlug, restaurantId);
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { slug } });
  }
  return { ...restaurant, slug };
}

/**
 * Build invoice / bill PDF and return buffer + meta. Uses current open session for table (or optional sessionId).
 * @param {{ allocateInvoiceNumber?: boolean, documentTitle?: string, invoiceNumberLabel?: string }} [options]
 */
export async function buildInvoiceBuffer(restaurantId, tableId, orderIds = null, sessionIdParam = null, options = {}) {
  const allocateInvoiceNumber = options.allocateInvoiceNumber !== false;
  const documentTitle = options.documentTitle || 'TAX INVOICE';
  const invoiceNumberLabel = options.invoiceNumberLabel || (allocateInvoiceNumber ? 'Invoice No' : 'Bill ref');

  const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
  if (!table) return null;

  let session = null;
  if (sessionIdParam) {
    session = await TableSession.findOne({ _id: sessionIdParam, restaurantId, tableId: table._id }).lean();
  } else {
    session = await TableSession.findOne({
      restaurantId,
      tableId: table._id,
      endedAt: null,
    }).lean();
  }
  if (!session) return null;

  const orderFilter = {
    restaurantId,
    tableId: table._id,
    sessionId: session._id,
    orderType: { $in: SESSION_ORDER_TYPES },
    status: { $ne: 'cancelled' },
  };
  if (orderIds?.length) orderFilter._id = { $in: orderIds };
  // MUST be PRINT_ORDER_FIELDS: this is exactly the "UPI QR missing" bug's sibling
  // on the Order side — see the constant's own comment for how it was found.
  const orders = await Order.find(orderFilter)
    .sort({ createdAt: 1 })
    .select(PRINT_ORDER_FIELDS)
    .lean();

  // MUST be PRINT_RESTAURANT_FIELDS: this restaurant is handed to
  // buildEscPosSessionInvoice, and the builders read these fields defensively, so a
  // narrower projection prints a wrong bill instead of throwing. The hand-written
  // list that used to be here omitted settings.billLayout, settings.paperWidth and
  // paymentConfig — so the settled bill ignored the Receipt designer's business
  // name and address, printed 32 columns on a store set to 80mm, and left the UPI
  // QR off entirely. All three were configured correctly; none of it survived here.
  const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
  if (!restaurant) return null;

  const gstRate = restaurant?.settings?.gstRatePercent;
  const gstBreakdown = computeSessionBill(session, orders, gstRate);

  const billSummary = {
    rawSubtotal: gstBreakdown.rawSubtotal,
    offerDiscountTotal: gstBreakdown.offerDiscountTotal,
    manualDiscountAmount: gstBreakdown.manualDiscountAmount,
    replacedOfferApplied: gstBreakdown.replacedOfferApplied,
    charges: gstBreakdown.charges,
    chargesTotal: gstBreakdown.chargesTotal,
    roundOff: gstBreakdown.roundOff,
  };

  let invoiceNumber;
  if (options.invoiceNumber) {
    // Offline replay: use the number the device already leased/printed — no $inc (the
    // lease already reserved it), so the GST sequence stays gap-free + matches the receipt.
    invoiceNumber = String(options.invoiceNumber);
  } else if (allocateInvoiceNumber) {
    const updated = await Restaurant.findByIdAndUpdate(
      restaurantId,
      { $inc: { lastInvoiceNumber: 1 } },
      { new: true }
    ).select('lastInvoiceNumber').lean();
    invoiceNumber = (updated?.lastInvoiceNumber ?? 0).toString().padStart(6, '0');
  } else {
    invoiceNumber = `PRO-${Date.now().toString(36).toUpperCase()}`;
  }

  // Aggregate payment info from session or orders
  let paymentInfo = null;
  if (session.payment?.status === 'paid') {
    paymentInfo = session.payment;
  } else {
    // Check if all orders are paid
    const paidOrder = orders.find((o) => o.payment?.status === 'paid');
    if (paidOrder) paymentInfo = paidOrder.payment;
  }

  // Pull B2B billing details from the lead order (populated by Tasks 4 + 5).
  const billing = orders[0]?.billing || null;

  const buffer = await generateInvoicePdf({
    restaurant,
    table,
    orders,
    gstBreakdown,
    invoiceNumber,
    paymentInfo,
    billSummary,
    customerName: session.customerName || null,
    customerPhone: session.customerPhone || null,
    documentTitle,
    invoiceNumberLabel,
    isProforma: !allocateInvoiceNumber,
    billing,
  });

  return {
    buffer,
    invoiceNumber,
    table,
    restaurant,
    orders,
    gstBreakdown,
    paymentInfo,
    billSummary,
  };
}

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId || req.user?.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function list(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await getRestaurantWithSlug(restaurantId, 'name slug');
    const tables = await Table.find({ restaurantId }).sort({ tableNumber: 1 }).lean();
    const slug = restaurant?.slug;
    // `hasOpenSession` is the same signal the move-to-table guard uses, so the
    // free-table picker and the server agree on what "free" means. Additive: one
    // query over a small collection, and existing consumers can ignore it.
    const openSessions = await TableSession.find({ restaurantId, endedAt: null })
      .select('tableId mergedTableIds').lean();
    // #322 Bug 7: a table absorbed into someone else's merged seating carries no
    // session of its own, so counting only `tableId` left it looking free and the
    // waitlist offered it as a spot to seat a new party on. Occupancy is the
    // server's knowledge — the picker must not have to reconstruct it.
    const occupied = new Set(
      openSessions.flatMap((s) => [String(s.tableId), ...(s.mergedTableIds || []).map(String)])
    );
    const tablesWithQrUrl = tables.map((t) => ({
      ...t,
      hasOpenSession: occupied.has(String(t._id)),
      qrUrl: t.qrToken ? getQrUrlForToken(restaurantId, t.qrToken, slug, t.tableType) : t.qrUrl,
    }));
    res.json(tablesWithQrUrl);
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableNumber, label, isAc, capacity } = req.body;
    if (tableNumber == null) {
      return res.status(400).json({ error: 'tableNumber required' });
    }
    const restaurant = await getRestaurantWithSlug(restaurantId, 'plan.tier plan.trialEndsAt plan.trialTableLimit slug');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const tableLimit = getTableLimit(restaurant);
    if (tableLimit != null) {
      const currentCount = await Table.countDocuments({ restaurantId });
      if (currentCount >= tableLimit) {
        return res.status(403).json({
          error: `Plan limited to ${tableLimit} tables. Upgrade to add more.`,
        });
      }
    }
    const existing = await Table.findOne({ restaurantId, tableNumber: Number(tableNumber) });
    if (existing) {
      return res.status(409).json({ error: 'Table number already exists' });
    }
    const cap = capacity != null ? Math.max(1, Math.min(99, Number(capacity) || 4)) : undefined;
    // Set the unique qrToken at insert time. Inserting with a null qrToken and
    // setting it on a follow-up save() trips the global (non-sparse) unique index on
    // qrToken whenever two table-creates overlap platform-wide → E11000 dup { qrToken: null }.
    const token = generateTableToken();
    const qrUrl = getQrUrlForToken(restaurantId, token, restaurant?.slug);
    const table = await Table.create({
      restaurantId,
      tableNumber: Number(tableNumber),
      label: label || undefined,
      isAc: isAc === true,
      qrToken: token,
      qrUrl,
      ...(cap !== undefined && { capacity: cap }),
    });
    res.status(201).json(table);
  } catch (err) {
    next(err);
  }
}

export async function bulkCreate(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const body = req.body;
    let items = [];
    const defaultIsAc = body.isAc === true;
    const defaultCapacity = body.capacity != null ? Math.max(1, Math.min(99, Number(body.capacity) || 4)) : 4;
    if (Array.isArray(body)) {
      items = body.map((o) => ({
        tableNumber: Number(o.tableNumber),
        label: o.label || undefined,
        isAc: o.isAc === true,
        capacity: o.capacity != null ? Math.max(1, Math.min(99, Number(o.capacity) || 4)) : defaultCapacity,
      }));
    } else if (body.tableType === 'counter' && (body.count === 1 || body.count == null)) {
      items = [{ tableType: 'counter', label: body.label || 'Counter Pickup' }];
    } else if (typeof body.count === 'number' && body.count > 0) {
      const existing = await Table.find({ restaurantId }).select('tableNumber');
      const used = new Set(existing.map((t) => t.tableNumber));
      let nextNum = 1;
      while (items.length < body.count) {
        if (!used.has(nextNum)) items.push({ tableNumber: nextNum, label: undefined, isAc: defaultIsAc, capacity: defaultCapacity });
        nextNum += 1;
      }
    } else {
      return res.status(400).json({
        error: 'Send array of { tableNumber, label? } or { count: number }',
      });
    }
    if (items.length === 0) {
      return res.status(400).json({ error: 'No tables to create' });
    }
    const restaurant = await getRestaurantWithSlug(restaurantId, 'plan.tier plan.trialEndsAt plan.trialTableLimit slug');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const tableLimit = getTableLimit(restaurant);
    const slug = restaurant.slug;
    if (tableLimit != null) {
      const currentCount = await Table.countDocuments({ restaurantId });
      if (currentCount + items.length > tableLimit) {
        return res.status(403).json({
          error: `Plan limited to ${tableLimit} tables. You have ${currentCount}. Upgrade to add more.`,
        });
      }
    }
    const created = [];
    for (const item of items) {
      const { tableNumber, label, isAc, capacity: itemCapacity, tableType: itemTableType } = item;
      if (itemTableType === 'counter') {
        const existingCounter = await Table.findOne({ restaurantId, tableType: 'counter' });
        if (existingCounter) continue;
        const counterToken = `counter_${restaurantId}_${Date.now()}`;
        const table = await Table.create({
          restaurantId,
          tableType: 'counter',
          tableNumber: 0,
          label: label || 'Counter Pickup',
          qrToken: counterToken,
        });
        created.push(table);
        continue;
      }
      const exists = await Table.findOne({ restaurantId, tableNumber });
      if (exists) continue;
      const cap = itemCapacity != null ? Math.max(1, Math.min(99, Number(itemCapacity) || 4)) : 4;
      // qrToken at insert time — see create() above (avoids the null-qrToken unique collision).
      const token = generateTableToken();
      const qrUrl = getQrUrlForToken(restaurantId, token, slug);
      const table = await Table.create({
        restaurantId,
        tableNumber,
        label: label || undefined,
        isAc: isAc === true,
        capacity: cap,
        qrToken: token,
        qrUrl,
      });
      created.push(table);
    }
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
}

function parseTableCsv(csvString) {
  const lines = String(csvString).split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return { headers: [], rows: [] };
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/^["']|["']$/g, ''));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const values = [];
    let current = '';
    let inQuotes = false;
    for (let j = 0; j < lines[i].length; j++) {
      const ch = lines[i][j];
      if (ch === '"' || ch === "'") inQuotes = !inQuotes;
      else if (ch === ',' && !inQuotes) { values.push(current.trim()); current = ''; }
      else current += ch;
    }
    values.push(current.trim());
    const row = {};
    headers.forEach((h, idx) => { row[h] = values[idx] !== undefined ? values[idx] : ''; });
    rows.push(row);
  }
  return { headers, rows };
}

function parseIsAc(val) {
  if (val == null || val === '') return false;
  const v = String(val).trim().toLowerCase();
  return v === 'yes' || v === 'true' || v === '1' || v === 'y';
}

export async function getTableCsvTemplate(req, res, next) {
  try {
    assertRestaurantMatch(req);
    const csv = 'tableNumber,label,capacity,isAc\n1,Window,4,no\n2,,6,yes';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="tables-import-template.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
}

export async function importTableCsv(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const csvRaw = req.body?.csv ?? req.body?.data;
    if (!csvRaw || typeof csvRaw !== 'string') {
      return res.status(400).json({ error: 'Request body must include csv (string)' });
    }
    const { rows } = parseTableCsv(csvRaw);
    const errors = [];
    const items = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const tableNumber = Number(r.tablenumber ?? r.table_number ?? r.tableNumber ?? 0);
      if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > 999) {
        errors.push({ row: i + 2, message: 'Invalid or missing tableNumber (1-999)' });
        continue;
      }
      const label = (r.label ?? '').trim() || undefined;
      const cap = r.capacity != null && r.capacity !== '' ? Number(r.capacity) : 4;
      const capacity = Math.max(1, Math.min(99, Number.isFinite(cap) ? cap : 4));
      const isAc = parseIsAc(r.isac ?? r.is_ac ?? r.isac);
      items.push({ tableNumber, label, capacity, isAc });
    }
    if (items.length === 0) {
      return res.status(400).json({ error: 'No valid rows. Need tableNumber (1-999) per row.', errors });
    }
    const restaurant = await getRestaurantWithSlug(restaurantId, 'plan.tier plan.trialEndsAt plan.trialTableLimit slug');
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const tableLimit = getTableLimit(restaurant);
    const slug = restaurant.slug;
    const currentCount = await Table.countDocuments({ restaurantId });
    if (tableLimit != null && currentCount + items.length > tableLimit) {
      return res.status(403).json({
        error: `Plan limited to ${tableLimit} tables. You have ${currentCount}. Upgrade to add more.`,
      });
    }
    let created = 0;
    for (const { tableNumber, label, isAc, capacity } of items) {
      const exists = await Table.findOne({ restaurantId, tableNumber });
      if (exists) continue;
      // qrToken at insert time — see create() above (avoids the null-qrToken unique collision).
      const token = generateTableToken();
      const qrUrl = getQrUrlForToken(restaurantId, token, slug);
      const table = await Table.create({
        restaurantId,
        tableNumber,
        label,
        isAc,
        capacity,
        qrToken: token,
        qrUrl,
      });
      created += 1;
    }
    res.json({ created, errors: errors.length ? errors : undefined });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const { label, isAc, capacity, orderingEnabled } = req.body;
    const updates = {};
    if (label !== undefined) updates.label = label || undefined;
    if (typeof isAc === 'boolean') updates.isAc = isAc;
    if (capacity != null) updates.capacity = Math.max(1, Math.min(99, Number(capacity) || 4));
    if (typeof orderingEnabled === 'boolean') updates.orderingEnabled = orderingEnabled;
    const table = await Table.findOneAndUpdate(
      { _id: tableId, restaurantId },
      { $set: updates },
      { new: true }
    );
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }
    res.json(table);
  } catch (err) {
    next(err);
  }
}

export async function getQrPdf(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await getRestaurantWithSlug(restaurantId, 'name slug');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const buffer = await generateQRPdf(restaurantId, restaurant.name, restaurant.slug);
    if (!buffer) {
      return res.status(404).json({ error: 'No tables found. Add tables first.' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="tableos-qr-${restaurant.name.replace(/[^a-z0-9]/gi, '-')}.pdf"`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function getSingleTableQrPdf(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const table = await Table.findOne({ _id: tableId, restaurantId });
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }
    const restaurant = await getRestaurantWithSlug(restaurantId, 'name slug');
    if (!table.qrToken) {
      table.qrToken = generateTableToken();
      table.qrUrl = getQrUrlForToken(restaurantId, table.qrToken, restaurant?.slug);
      await table.save();
    }
    const buffer = await generateSingleTableQRPdf(table, restaurantId, restaurant?.name || 'Restaurant', restaurant?.slug);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="table-${table.tableNumber}-qr.pdf"`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function getWaitlistCounterQrPdf(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await getRestaurantWithSlug(restaurantId, 'name plan slug');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    if (!hasPlanFeature(restaurant, 'waitlist')) {
      return res.status(403).json({ error: 'Waitlist is available on Growth plan and above' });
    }
    const buffer = await generateWaitlistCounterQRPdf(restaurantId, restaurant?.name || 'Restaurant', restaurant?.slug);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="waitlist-counter-qr-${(restaurant?.name || 'restaurant').replace(/[^a-z0-9]/gi, '-')}.pdf"`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

// A waitlist join and the eventual punch are two completely disconnected
// moments today — a guest hands over their number to get seated, then the
// captain has to ask for it again from scratch. This closes that gap: the
// most recent party seated at this table (via the digital waitlist, within
// the last hour) is offered as a suggestion the punch screen can pre-fill.
//
// Time-boxed deliberately, not "the latest ever seated here" — a table turns
// over all day, and a seating from three hours ago is a completely different
// party by the time someone new sits down. An hour comfortably covers the
// browse-the-menu gap between being seated and the first order going in,
// without still firing for the table's SECOND occupant of the evening.
const WAITLIST_GUEST_SUGGESTION_WINDOW_MS = 60 * 60 * 1000;

export async function getPendingWaitlistGuest(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    // #322 Bug 7b: the prefill must belong to the SESSION the cart is for, not
    // merely to the table. The tile shows the name off the session's latest
    // order while this returned the most recently seated party within an hour,
    // so once two parties touched one table the two disagreed — Party 1's name
    // on the spot, Party 2's in the cart.
    //
    // PR for Bug 7 stops two parties landing on one table in the first place.
    // This closes the residual: a seating that PREDATES the open session belongs
    // to whoever sat here before, and is never this cart's guest.
    const openSession = await TableSession.findOne({
      restaurantId,
      endedAt: null,
      $or: [{ tableId }, { mergedTableIds: tableId }],
    })
      .select('startedAt')
      .sort({ startedAt: -1 })
      .lean();
    const windowStart = new Date(Date.now() - WAITLIST_GUEST_SUGGESTION_WINDOW_MS);
    // With a session open, the floor is whichever bound is LATER: never suggest a
    // party seated before this session began. With no session yet (the captain is
    // punching the first order), the hour window stands on its own.
    const since = openSession?.startedAt && openSession.startedAt > windowStart
      ? openSession.startedAt
      : windowStart;
    const entry = await WaitlistEntry.findOne({
      restaurantId,
      tableId,
      status: 'seated',
      seatedAt: { $gte: since },
    })
      .sort({ seatedAt: -1 })
      .select('guestName phone seatedAt')
      .lean();
    if (!entry || (!entry.guestName && !entry.phone)) {
      return res.json({ guest: null });
    }
    res.json({ guest: { name: entry.guestName || null, phone: entry.phone || null } });
  } catch (err) {
    next(err);
  }
}

export async function getTableBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }

    const openSession = await TableSession.findOne({
      restaurantId,
      endedAt: null,
      $or: [{ tableId: table._id }, { mergedTableIds: table._id }],
    })
      .select('manualDiscount payment billRequestedAt customerName customerPhone')
      .lean();

    if (!openSession) {
      return res.json({
        tableId: table._id,
        tableNumber: table.tableNumber,
        orders: [],
        subtotalSum: 0,
        totalSum: 0,
        noSession: true,
      });
    }

    const latestForGuest = await Order.findOne({
      restaurantId,
      sessionId: openSession._id,
      status: { $ne: 'cancelled' },
    })
      .sort({ createdAt: -1 })
      .select('customerName customerPhone')
      .lean();

    const orders = await Order.find({
      restaurantId,
      sessionId: openSession._id,
      orderType: { $in: SESSION_ORDER_TYPES },
      status: { $ne: 'cancelled' },
    })
      .sort({ createdAt: 1 })
      .select('orderNumber items subtotal total createdAt status appliedOffer appliedCombos _id charges roundOff')
      .lean();

    const subtotalSum = orders.reduce((sum, o) => sum + (o.subtotal ?? 0), 0);
    const totalSum = orders.reduce((sum, o) => sum + (o.total ?? 0), 0);

    const restaurant = await Restaurant.findById(restaurantId).select('settings.gstRatePercent settings.loyalty plan').lean();
    const gstRate = restaurant?.settings?.gstRatePercent;
    const billBreakdown = computeSessionBill(openSession, orders, gstRate);

    // Loyalty block — only when plan feature enabled + restaurant setting on + session has phone
    let loyaltyPayload = { enabled: false };
    const loyaltyEnabled =
      restaurant?.settings?.loyalty?.enabled === true &&
      hasPlanFeature(restaurant, 'loyaltyProgram');
    if (loyaltyEnabled && openSession.customerPhone) {
      const customer = await loyaltyResolveCustomer(restaurantId, {
        phone: openSession.customerPhone,
      });
      loyaltyPayload = {
        enabled: true,
        balance: customer?.loyaltyPoints ?? 0,
        redeemValuePerPoint: restaurant.settings.loyalty.redeemValuePerPoint ?? 1,
        minRedeemPoints: restaurant.settings.loyalty.minRedeemPoints ?? 0,
      };
    }

    const payload = {
      tableId: table._id,
      tableNumber: table.tableNumber,
      sessionId: openSession._id,
      orders,
      subtotalSum,
      totalSum,
      grandTotal: billBreakdown.grandTotal,
      customerName: openSession.customerName || '',
      customerPhone: openSession.customerPhone || '',
      orderCustomerHint:
        latestForGuest?.customerName || latestForGuest?.customerPhone
          ? {
              customerName: latestForGuest.customerName || '',
              customerPhone: latestForGuest.customerPhone || '',
            }
          : null,
      manualDiscount: openSession.manualDiscount || null,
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
      loyalty: loyaltyPayload,
    };

    res.json(payload);
  } catch (err) {
    next(err);
  }
}

export async function getInvoicePdf(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const orderIds = req.query.orderIds ? req.query.orderIds.split(',').map((id) => id.trim()).filter(Boolean) : null;
    const sessionId = req.query.sessionId?.trim() || null;
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId, {});
    if (!result) {
      return res.status(404).json({ error: 'No active session for this table. Place an order or close session first.' });
    }
    const { buffer, invoiceNumber, table } = result;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="invoice-table-${table.tableNumber}-${invoiceNumber}.pdf"`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

/** Proforma bill PDF — does not consume tax invoice number sequence. */
export async function getBillPdf(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const orderIds = req.query.orderIds ? req.query.orderIds.split(',').map((id) => id.trim()).filter(Boolean) : null;
    const sessionId = req.query.sessionId?.trim() || null;
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId, {
      allocateInvoiceNumber: false,
      documentTitle: 'BILL',
      invoiceNumberLabel: 'Bill ref',
    });
    if (!result) {
      return res.status(404).json({ error: 'No active session for this table. Place an order or close session first.' });
    }
    const { buffer, invoiceNumber, table } = result;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="bill-table-${table.tableNumber}-${invoiceNumber}.pdf"`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function postInvoiceEmail(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const customerEmail = req.body?.customerEmail?.trim();
    if (!customerEmail) {
      return res.status(400).json({ error: 'customerEmail is required' });
    }
    const orderIds = req.body?.orderIds ? (Array.isArray(req.body.orderIds) ? req.body.orderIds : [req.body.orderIds]).map((id) => String(id).trim()).filter(Boolean) : null;
    const sessionId = req.body?.sessionId?.trim() || null;
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId, {});
    if (!result) {
      return res.status(404).json({ error: 'No active session for this table. Place an order or close session first.' });
    }
    const { buffer, invoiceNumber, table, restaurant } = result;
    await sendInvoiceEmail({
      to: customerEmail,
      restaurantName: restaurant.name,
      tableNumber: table.tableNumber,
      invoiceNumber,
      pdfBuffer: buffer,
    });
    res.json({ success: true, message: 'Invoice sent to ' + customerEmail });
  } catch (err) {
    if (err.message === 'Email is not configured') {
      return res.status(503).json({ error: 'Email is not configured. Set SMTP in server environment.' });
    }
    next(err);
  }
}

export async function postPrintInvoice(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const orderIds = req.query.orderIds ? req.query.orderIds.split(',').map((id) => id.trim()).filter(Boolean) : null;
    const sessionId = req.query.sessionId?.trim() || null;
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId, {});
    if (!result) {
      return res.status(404).json({ error: 'No active session for this table. Place an order or close session first.' });
    }
    const { restaurant, orders, gstBreakdown, invoiceNumber, paymentInfo, billSummary, table } = result;
    const settings = restaurant?.settings || {};
    if (!settings.printerType || settings.printerType === 'none') {
      return res.status(400).json({ error: 'Printing is disabled in Settings → Printer' });
    }

    const escBuf = buildEscPosSessionInvoice({
      restaurant,
      table,
      orders,
      gstBreakdown,
      invoiceNumber,
      paymentInfo,
      billSummary,
    });
    // Deliberately NOT area-routed, same as printOrderEscpos in
    // order.controller.js: this is the manual "print invoice" action — the
    // original already went to the table's area printer automatically via
    // settle (markBillDone, a few hundred lines below). A staffer reprinting
    // needs it at the counter where they're standing, not at the hall printer.
    await queuePrintJob(restaurantId, escBuf, {
      type: 'invoice',
      printerKey: BILL_KEY,
      label: `Invoice #${invoiceNumber}`,
    });
    return res.json({ success: true, message: 'Invoice queued for print' });
  } catch (err) {
    next(err);
  }
}

/**
 * Record that a bill slip was printed for this table, so the spot-map tile can
 * show "Bill printed" (flags.tableBillStates). Called by the dashboard's
 * printDispatcher after a successful print: five of its six print routes build
 * ESC/POS bytes in the browser and never touch the server, so the server cannot
 * learn of a print by watching its own print endpoints.
 *
 * Deliberately dumb and idempotent. No open session, or one already paid, is a
 * 200 { stamped: false } rather than an error: the staff member did print
 * something, there is just nothing to colour, and a reprint of a settled bill
 * must not resurrect state. Re-printing an unpaid bill moves the timestamp
 * forward (the latest slip is the one the customer holds). Matches tableId OR
 * mergedTableIds so a linked child table finds its parent's session.
 *
 * The table:updated emit is NOT optional: SpotMapPage only has a 15-second poll
 * behind its socket events, so without it the tile would sit unchanged for up to
 * 15s after the print - the "status not updating" complaint all over again.
 * Same event and payload shape as settle (markBillDone). Not flag-gated: with
 * the flag off nothing reads billPrintedAt, so stamping it is harmless.
 */
export async function markBillPrinted(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    // updateMany, not findOneAndUpdate: on a merged table an absorbed child can carry a stray
    // empty open session next to the parent's, and picking "one" of them is unspecified —
    // the tile reads the parent's. Stamping the stray one too harms nothing.
    const r = await TableSession.updateMany(
      {
        restaurantId,
        endedAt: null,
        $or: [{ tableId }, { mergedTableIds: tableId }],
        'payment.status': { $ne: 'paid' },
      },
      { $set: { billPrintedAt: new Date() } },
    );
    if (!r.modifiedCount) return res.json({ ok: true, stamped: false });
    const io = req.app.get('io');
    if (io) emitToBoards(io, restaurantId, 'table:updated', { tableId: String(tableId) });
    return res.json({ ok: true, stamped: true });
  } catch (err) {
    next(err);
  }
}

/** Raw ESC/POS session invoice for WebUSB (dashboard). Query: orderIds, sessionId — same as print-invoice. */
export async function getInvoiceEscpos(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const orderIds = req.query.orderIds ? req.query.orderIds.split(',').map((id) => id.trim()).filter(Boolean) : null;
    const sessionId = req.query.sessionId?.trim() || null;
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId, {});
    if (!result) {
      return res.status(404).json({ error: 'No active session for this table. Place an order or close session first.' });
    }
    const { restaurant, table, orders, gstBreakdown, invoiceNumber, paymentInfo, billSummary } = result;
    const escBuf = buildEscPosSessionInvoice({
      restaurant,
      table,
      orders,
      gstBreakdown,
      invoiceNumber,
      paymentInfo,
      billSummary,
    });
    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Disposition', `inline; filename="invoice-${invoiceNumber}.bin"`);
    res.send(Buffer.from(escBuf));
  } catch (err) {
    next(err);
  }
}

/**
 * The dashboard's own button labels this "Close session (mark bill paid)" —
 * so it has to actually mark the bill paid, not just free the table. Revenue
 * now counts only settled orders (payment.status='paid', dated by
 * payment.paidAt — see settledMatch, orderRollup.js, and
 * 2026-08-30-settlement-based-revenue-recognition-design.md §4.5): a table
 * closed here without this would silently vanish from every sales report
 * forever, despite the button's own promise. No payment breakdown is
 * collected on this path, so it stamps a single flat 'manual' payment for
 * the whole session — mirrors markBillDone's own non-split-tender fallback,
 * minus the split-tender UI this lightweight close never had.
 *
 * The exception: a session with no non-cancelled orders (the QR was scanned,
 * nothing was ordered, or the only round was cancelled) has no revenue to
 * protect, so it is closed with endedAt/closedBy only. Stamping it would put a
 * zero-rupee "paid" session in the books.
 */
export async function closeSession(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }
    const now = new Date();
    const closedBy = req.user?.id?.toString() || req.user?._id?.toString() || 'owner';
    // Close FIRST, atomically, with only endedAt/closedBy: once endedAt is set no
    // punch can join this session (upsertOpenSession filters on endedAt: null), so
    // the order count below can no longer miss an order that raced the close.
    const session = await TableSession.findOneAndUpdate(
      { restaurantId, endedAt: null, $or: [{ tableId: table._id }, { mergedTableIds: table._id }] },
      { $set: { endedAt: now, closedBy } },
      { new: true }
    );
    if (!session) {
      return res.status(404).json({ error: 'No open session for this table' });
    }
    // Scoped to the session closed above (not the table): a merged seating's orders
    // hang off the session, and a table can carry earlier closed sessions.
    const liveOrders = await Order.countDocuments({
      restaurantId, sessionId: session._id, status: { $nin: ['cancelled', 'rejected'] },
    });
    // Nothing bought (scanned-but-never-ordered "Seated" tile, or the only round was
    // cancelled): no revenue to protect, so no stamps - they would write a
    // zero-rupee settled session into the books.
    if (liveOrders > 0) {
      const stamped = await TableSession.findOneAndUpdate(
        { _id: session._id },
        { $set: { 'payment.status': 'paid', 'payment.method': 'manual', 'payment.paidAt': now } },
        { new: true },
      );
      Object.assign(session, stamped ? { payment: stamped.payment } : {});
      // Money reports aggregate per ORDER, not per session - every order in the
      // session needs the same stamp, same as markBillDone.
      await Order.updateMany(
        { restaurantId, sessionId: session._id, status: { $ne: 'cancelled' } },
        { $set: {
          paymentMethod: 'manual',
          'payment.status': 'paid',
          'payment.method': 'manual',
          'payment.paidAt': now,
        } },
      );
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
    const restaurantName = restaurant?.name ?? '';
    const io = req.app.get('io');
    if (io) {
      io.of('/customer').to(`table:${restaurantId}:${table._id}`).emit('session:closed', { restaurantName });
    }
    res.json({ success: true, session, message: 'Session closed; table is free.' });

    // K1 (#174): session closed without billing — chefs' queues must let go of its orders.
    // Soft, deferred, never flag-checked (same as markBillDone).
    import('../services/kitchen/closeQueueForBilling.js')
      .then(({ closeQueueForBilling }) => closeQueueForBilling({ restaurantId, sessionId: session._id }))
      .catch((e) => console.error('[chef-queue] could not close queue entries on session close:', e.message));
  } catch (err) {
    next(err);
  }
}

/** Mark bill done (manual payment received) and close session. Used from table map. */
// Predict whether the NEXT settle will be the free "lucky" bill, so the settle sheet can
// show ₹0 up-front. The server's atomic counter at settle remains authoritative.
export async function luckyBillNext(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const r = await Restaurant.findById(restaurantId).select('settings.luckyBill').lean();
    const lb = r?.settings?.luckyBill;
    if (!lb?.enabled) return res.json({ enabled: false, nextIsFree: false });
    const everyN = Math.max(1, Number(lb.everyN) || 90);
    const count = Number(lb.count) || 0;
    res.json({ enabled: true, everyN, count, nextIsFree: (count + 1) % everyN === 0 });
  } catch (err) { next(err); }
}

/**
 * #308: staff attended a waiter / assistance call — take the badge off the tile.
 *
 * Covers EVERY open session on the table, merged seating included, by the same
 * `$or` the rest of this controller uses: a merged group shows one shared tile,
 * so clearing one of its sessions would leave the badge up.
 *
 * Idempotent: clearing a table nobody called from is a 200 with cleared 0, not
 * a 404. Two waiters both tapping Attended is the normal case, not an error.
 */
export async function clearAssistance(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;

    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const result = await TableSession.updateMany(
      {
        restaurantId,
        endedAt: null,
        $or: [{ tableId: table._id }, { mergedTableIds: table._id }],
        assistanceRequestedAt: { $ne: null },
      },
      { $unset: { assistanceRequestedAt: '', assistanceType: '' } },
    );

    const io = req.app.get('io');
    if (io) emitToBoards(io, restaurantId, 'table:updated', { tableId: String(table._id) });

    res.json({ ok: true, cleared: result.modifiedCount ?? 0 });
  } catch (err) {
    next(err);
  }
}

export async function markBillDone(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;

    // Optional B2B billing capture. Validate up-front so we never half-close
    // a session against malformed input.
    const billingInput = req.body?.billing;
    let billingPayload = null;
    if (billingInput && (billingInput.isB2B || billingInput.gstin || billingInput.legalName)) {
      if (!isValidGstin(billingInput.gstin)) {
        return res.status(400).json({
          error: 'Invalid GSTIN format. Expected 15 chars: 2-digit state + 10-char PAN + entity code + Z + checksum.',
        });
      }
      if (!billingInput.legalName || typeof billingInput.legalName !== 'string' || !billingInput.legalName.trim()) {
        return res.status(400).json({ error: 'Legal name is required for B2B invoice.' });
      }
      billingPayload = {
        gstin: billingInput.gstin,
        legalName: billingInput.legalName.trim(),
        isB2B: true,
      };
    }

    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }

    const sessionDoc = await TableSession.findOne({
      restaurantId,
      endedAt: null,
      $or: [{ tableId: table._id }, { mergedTableIds: table._id }],
    });
    if (!sessionDoc) {
      return res.status(404).json({ error: 'No open session for this table' });
    }

    const orders = await Order.find({
      restaurantId,
      sessionId: sessionDoc._id,
      orderType: { $in: SESSION_ORDER_TYPES },
      status: { $ne: 'cancelled' },
    })
      .select('items appliedOffer appliedCombos')
      .lean();

    // One restaurant read for the whole settle (settings + plan + flags + name) — was 3 separate findByIds.
    const restaurantRow = await Restaurant.findById(restaurantId).select('settings plan flags name').lean();
    const gstRate = restaurantRow?.settings?.gstRatePercent;

    // ---------- Offer on settle (before bill compute) ----------
    const offerIdBill = req.body?.offerId || null;
    const offerCodeBill = req.body?.offerCode || null;
    const manualDiscountBill = req.body?.manualDiscount || null;
    const loyaltyPointsCheck = req.body?.loyaltyRedeemPoints != null
      ? Math.floor(Number(req.body.loyaltyRedeemPoints))
      : 0;

    // Mutual exclusivity: offer + other discount type → 400 (mirrors counter guard).
    if ((offerIdBill || offerCodeBill) && (manualDiscountBill || loyaltyPointsCheck > 0)) {
      return res.status(400).json({ error: 'Only one discount can be applied' });
    }

    let billAppliedOffer = undefined;
    let billOfferDiscountAmount = 0;
    if (offerIdBill || (offerCodeBill && String(offerCodeBill).trim())) {
      // Build item list across all session orders for resolveAppliedOffer.
      const sessionSubtotal = ordersRawSubtotal(orders);
      // Voided lines must not count toward offer eligibility or its base —
      // otherwise a voided combo component still "completes" the combo.
      const sessionItems = orders.flatMap((o) =>
        (o.items || [])
          .filter((it) => !isItemVoided(it))
          .map((it) => ({
            menuItemId: it.menuItemId,
            price: Number(it.price) || 0,
            quantity: Number(it.quantity) || 0,
          }))
      );
      try {
        ({ appliedOffer: billAppliedOffer, discountAmount: billOfferDiscountAmount } = await resolveAppliedOffer({
          restaurantId,
          offerId: offerIdBill,
          offerCode: offerCodeBill,
          items: sessionItems,
          subtotal: sessionSubtotal,
        }));
      } catch (err) {
        if (err.status === 400) {
          return res.status(400).json({
            error: err.message,
            ...(err.missingComboItems && { missingComboItems: err.missingComboItems }),
          });
        }
        throw err;
      }
      // Apply via the session-level manualDiscount (replacedOffer:true) mechanism.
      // This makes computeSessionBill subtract it ONCE, session-wide, rather than
      // per-order via cappedOfferDiscountForOrder (which would multiply with N orders).
      sessionDoc.manualDiscount = {
        name: billAppliedOffer.label,
        type: 'fixed',
        discountType: 'fixed',
        value: billOfferDiscountAmount,
        amount: billOfferDiscountAmount,
        replacedOffer: true,
      };
    }
    // ---------- End offer on settle ----------

    // ---------- Loyalty redeem (before bill compute) ----------
    const loyaltyEnabledBill =
      restaurantRow?.settings?.loyalty?.enabled === true &&
      hasPlanFeature(restaurantRow, 'loyaltyProgram');
    const loyaltyRedeemPointsBill = req.body?.loyaltyRedeemPoints != null
      ? Math.floor(Number(req.body.loyaltyRedeemPoints))
      : 0;
    let loyaltyCustomerBill = null;
    let loyaltyPreviewBill = null;
    const performedByBill = { userId: req.user?.id, name: req.user?.name, role: req.user?.role };

    if (loyaltyRedeemPointsBill > 0 && loyaltyEnabledBill) {
      loyaltyCustomerBill = await loyaltyResolveCustomer(restaurantId, {
        phone: sessionDoc.customerPhone,
      });
      if (loyaltyCustomerBill) {
        const billRawSubtotal = ordersRawSubtotal(orders);
        try {
          loyaltyPreviewBill = previewRedeem(restaurantRow, loyaltyCustomerBill, loyaltyRedeemPointsBill, billRawSubtotal);
        } catch (previewErr) {
          if (previewErr.status === 400) {
            return res.status(400).json({ error: previewErr.message });
          }
          throw previewErr;
        }
        // Inject loyalty discount onto the session so computeSessionBill reduces grandTotal.
        sessionDoc.manualDiscount = {
          name: 'Loyalty redemption',
          discountType: 'fixed',
          type: 'fixed',
          value: loyaltyPreviewBill.redeemAmount,
          amount: loyaltyPreviewBill.redeemAmount,
        };
      }
    }
    // ---------- End loyalty redeem setup ----------

    /**
     * A discount applied while the shop was OFFLINE arrives here, in the settle itself.
     *
     * Online a staffer applies one through POST /tables/:id/discount, which writes it to
     * the session before the settle is ever sent. During an outage that endpoint is
     * unreachable — the hub serves reads and the op-log, not session mutations — so the
     * discount travels in the bill_done op's own body and lands here at replay, applied
     * to the same `sessionDoc.manualDiscount` the offer and loyalty branches above use.
     * Same field, same `computeSessionBill`, so an offline discount bills exactly as an
     * online one would.
     *
     * `maxAmount` is passed through UNCAPPED on purpose: computeSessionBill applies the
     * cap itself (a "10% up to 100" preset), and pre-capping here would be a second
     * implementation of the rule that already lives there.
     *
     * Inert online: the dashboard never puts `manualDiscount` in a session settle body,
     * because online the discount is already on the session by the time it settles. The
     * mutual-exclusivity guard above has already rejected this combined with an offer or
     * loyalty, so reaching here means it is the only discount in play.
     */
    if (manualDiscountBill && !offerIdBill && !offerCodeBill && !(loyaltyPointsCheck > 0)) {
      const rawType = manualDiscountBill.type ?? manualDiscountBill.discountType;
      const dType = (rawType === 'flat' || rawType === 'fixed') ? 'fixed'
        : (rawType === 'percent' || rawType === 'percentage') ? 'percentage'
          : null;
      const dValue = Number(manualDiscountBill.value);
      const dMax = manualDiscountBill.maxAmount != null ? Number(manualDiscountBill.maxAmount) : null;

      // Refused rather than silently ignored: a malformed discount that quietly does
      // nothing bills the customer the FULL amount after a staffer watched a discount
      // go on at the till, and nothing anywhere would say why.
      if (!dType) return res.status(400).json({ error: "manualDiscount.type must be 'flat', 'fixed', 'percent', or 'percentage'" });
      if (!Number.isFinite(dValue) || dValue < 0) return res.status(400).json({ error: 'manualDiscount.value must be a non-negative number' });
      if (dType === 'percentage' && dValue > 100) return res.status(400).json({ error: 'Percentage value cannot exceed 100' });
      if (dMax != null && (!Number.isFinite(dMax) || dMax < 0)) return res.status(400).json({ error: 'manualDiscount.maxAmount must be a non-negative number' });

      // Only fields ManualDiscountSchema declares — Mongoose drops the rest without a
      // word, which is exactly how `maxAmount` used to vanish. `discountType` is the
      // stored name (computeSessionBill reads `discountType || type`) and `presetName`
      // the stored label, so a `type`/`name` alias here would persist nothing.
      sessionDoc.manualDiscount = {
        presetName: manualDiscountBill.name || manualDiscountBill.presetName || undefined,
        discountType: dType,
        value: dValue,
        ...(dMax != null ? { maxAmount: dMax } : {}),
        appliedBy: req.user?.id || req.user?._id,
        appliedAt: new Date(),
      };
    }

    // Lucky bill: every Nth settled bill is automatically free (100% off). The counter is
    // separate from order numbers. Atomic $inc + modulo makes it race-safe (no reset needed:
    // count 90, 180, 270… are the free ones). It overrides any other discount on that bill.
    let luckyBillHit = false;
    if (restaurantRow?.settings?.luckyBill?.enabled) {
      const everyN = Math.max(1, Number(restaurantRow.settings.luckyBill.everyN) || 90);
      const bumped = await Restaurant.findOneAndUpdate(
        { _id: restaurantId, 'settings.luckyBill.enabled': true },
        { $inc: { 'settings.luckyBill.count': 1 } },
        { new: true, projection: { 'settings.luckyBill.count': 1 } },
      ).lean();
      const newCount = bumped?.settings?.luckyBill?.count || 0;
      if (newCount > 0 && newCount % everyN === 0) {
        luckyBillHit = true;
        sessionDoc.manualDiscount = {
          name: '90th Customer — FREE',
          discountType: 'percentage',
          value: 100,
          reason: 'other',                 // enum-safe; label lives in name/reasonNote
          reasonNote: `Every ${everyN} bills, this one is free`,
          replacedOffer: true,
        };
        sessionDoc.markModified('manualDiscount');
      }
    }

    const billForSession = computeSessionBill(sessionDoc.toObject ? sessionDoc.toObject() : sessionDoc, orders, gstRate);
    const { grandTotal } = billForSession;
    // Record the total ₹ discount (offer + manual/lucky) so daily reports can tally give-aways.
    sessionDoc.discountAmount = Math.round(((billForSession.offerDiscountTotal || 0) + (billForSession.manualDiscountAmount || 0)) * 100) / 100;

    // Push the discounted total + each round's discount share onto the orders so the
    // Orders list, order drawer, and analytics reflect the bill's discount — they all
    // read order.total / order.discountAmount, not the session. The session-level
    // discount is distributed across rounds proportional to raw subtotal so the parts
    // sum exactly to the session grandTotal (correct for flat/capped discounts).
    // Always redistribute, discount or not: the rounds' own totals are taxed per
    // round and must be replaced by their share of this ONE bill.
    if (orders.length) {
      const perOrder = distributeSessionTotals(orders, grandTotal, sessionDoc.discountAmount);
      const manualLabel = (billForSession.manualDiscountAmount || 0) > 0
        ? (sessionDoc.manualDiscount?.presetName
            || sessionDoc.manualDiscount?.reasonNote
            || billForSession.manualDiscountLabel
            || 'Discount')
        : null;
      await Order.bulkWrite(
        perOrder.map((p) => {
          const set = { total: p.total, discountAmount: p.discountAmount };
          if (manualLabel && p.discountAmount > 0) {
            set.manualDiscount = {
              name: manualLabel,
              discountType: sessionDoc.manualDiscount?.discountType || 'fixed',
              value: sessionDoc.manualDiscount?.value,
              amount: p.discountAmount,
            };
          }
          return { updateOne: { filter: { _id: p._id }, update: { $set: set } } };
        }),
        { ordered: false },
      );
    }

    let splits;
    try {
      splits = normalizeBillPaymentSplits(req.body || {}, grandTotal);
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }

    const now = new Date();
    const closedBy = req.user?.id?.toString() || req.user?._id?.toString() || 'owner';
    const isSplitTender = splits.length > 1;
    const primaryMethod = isSplitTender ? 'manual' : splits[0].method;

    sessionDoc.payment = sessionDoc.payment || {};
    sessionDoc.payment.status = 'paid';
    sessionDoc.payment.method = primaryMethod;
    sessionDoc.payment.paidAt = now;
    sessionDoc.payment.amount = grandTotal;
    sessionDoc.payment.split = splits;
    sessionDoc.markModified('payment');

    // Stamp the settled payment method on EVERY order in this session. Session settle
    // records the method on the session only; orders already marked 'served' during the
    // meal otherwise keep no paymentMethod, so order-level reports (Cash Register live
    // drawer, today-summary byPayment) miscount the sale — e.g. a cash bill lands in
    // "online". primaryMethod is 'manual' for split payments (folds into cash downstream).
    if (isSplitTender) {
      // Split tender: the breakdown lives session-wide but every money report aggregates
      // per ORDER, so allocate each method's ₹ across this session's orders proportional to
      // their raw subtotal (largest-remainder → parts sum exactly to each method's total).
      // Each order carries its share on `payment.split`; split-aware reporting distributes
      // the order's revenue across those methods instead of folding the whole bill into cash.
      const weights = orders.map((o) => orderRawSubtotal(o));
      const perMethodParts = splits.map((s) => allocateByWeight(weights, s.amount));
      await Order.bulkWrite(
        orders.map((o, i) => {
          const orderSplit = splits
            .map((s, si) => ({ method: s.method, amount: perMethodParts[si][i] }))
            .filter((r) => r.amount > 0);
          return {
            updateOne: {
              filter: { _id: o._id },
              update: { $set: {
                paymentMethod: primaryMethod,
                'payment.status': 'paid',
                'payment.method': primaryMethod,
                'payment.paidAt': now,
                'payment.split': orderSplit,
              } },
            },
          };
        }),
        { ordered: false },
      );
    } else {
      await Order.updateMany(
        { restaurantId, sessionId: sessionDoc._id, status: { $ne: 'cancelled' } },
        { $set: {
          paymentMethod: primaryMethod,
          'payment.status': 'paid',
          'payment.method': primaryMethod, // enum now includes upi/card/online (see Order.js)
          'payment.paidAt': now,
          'payment.split': splits, // single-tender: one row (mirrors session)
        } },
      );
    }

    // Phase 2: when spot-map ordering is on, settling auto-serves any still-open items.
    const rstFlags = restaurantRow; // reuse the settle's restaurant read
    if (rstFlags?.flags?.spotMapOrdering) {
      const liveOrders = await Order.find({
        restaurantId, sessionId: sessionDoc._id,
        orderType: { $in: SESSION_ORDER_TYPES }, status: { $nin: ['served', 'delivered', 'cancelled'] },
      });
      for (const lo of liveOrders) {
        let changed = false;
        for (const it of lo.items || []) {
          if (!it.billAdjustment?.voided && !it.served) { it.served = true; it.servedAt = now; changed = true; }
        }
        if (changed) lo.markModified('items');
        lo.status = 'served';
        lo.servedAt = lo.servedAt || now;
        await lo.save();
      }
    }

    sessionDoc.endedAt = now;
    sessionDoc.closedBy = closedBy;
    await sessionDoc.save();

    // Propagate the session's customer name onto the Customer record at settle too — covers
    // names captured via the PWA (no patchSessionGuest call). Blank-fill, best-effort.
    if (sessionDoc.customerPhone) {
      try {
        await upsertCustomerContact(restaurantId, { phone: sessionDoc.customerPhone, name: sessionDoc.customerName });
      } catch (e) {
        console.error('[markBillDone] customer contact upsert failed:', e?.message);
      }
    }

    // ---------- Offer post-save: bump usageCount + record redemption ----------
    if (billAppliedOffer?.offerId) {
      Offer.updateOne({ _id: billAppliedOffer.offerId }, { $inc: { usageCount: 1 } }).catch(() => {});
      recordRedemption({
        restaurantId,
        offer: billAppliedOffer,
        orderId: orders[0]?._id,
        sessionId: sessionDoc._id,
        source: 'session',
        customerPhone: sessionDoc.customerPhone,
      }).catch(() => {});
    }
    // ---------- End offer post-save ----------

    // ---------- Loyalty post-save: commit redeem then earn ----------
    if (loyaltyEnabledBill) {
      if (loyaltyPreviewBill && loyaltyCustomerBill) {
        try {
          await commitRedeem({
            restaurant: restaurantRow,
            customer: loyaltyCustomerBill,
            points: loyaltyPreviewBill.points,
            sessionId: sessionDoc._id,
            performedBy: performedByBill,
          });
        } catch (_redeemErr) {
          // best-effort: if commit fails after session is closed, log but do not 500
          console.error('[markBillDone] loyalty commitRedeem failed (session already closed):', _redeemErr.message);
        }
      }
      if (!loyaltyCustomerBill && sessionDoc.customerPhone) {
        loyaltyCustomerBill = await loyaltyResolveCustomer(restaurantId, {
          phone: sessionDoc.customerPhone,
        }).catch(() => null);
      }
      try {
        await creditLoyaltyPoints({
          restaurant: restaurantRow,
          customer: loyaltyCustomerBill,
          amount: grandTotal,
          sessionId: sessionDoc._id,
          performedBy: performedByBill,
        });
      } catch (_earnErr) {
        // best-effort: earn failure must not block the settle response
      }
    }
    // ---------- End loyalty ----------

    // Stamp the B2B billing payload on every order in this closed session so
    // the GST report and any reissued invoice carry the buyer GSTIN/legalName.
    if (billingPayload) {
      await Order.updateMany(
        {
          restaurantId,
          sessionId: sessionDoc._id,
          orderType: { $in: SESSION_ORDER_TYPES },
          status: { $ne: 'cancelled' },
        },
        { $set: { billing: billingPayload } }
      );
    }

    // Stamp payment split onto every order in this session so invoices and the
    // GST report can surface per-order payment breakdown.
    if (splits.length > 0) {
      await Order.updateMany(
        {
          restaurantId,
          sessionId: sessionDoc._id,
          orderType: { $in: SESSION_ORDER_TYPES },
          status: { $ne: 'cancelled' },
        },
        { $set: { 'payment.split': splits } }
      );
    }

    const restaurantName = restaurantRow?.name ?? ''; // reuse the settle's restaurant read
    const io = req.app.get('io');
    if (io) {
      io.of('/customer').to(`table:${restaurantId}:${table._id}`).emit('session:closed', { restaurantName });
      // Staff-facing: settle had no staff socket event at all before this, so
      // TableMapPage/SpotMapPage could only learn a table freed up by polling.
      // Same event/payload shape already used on table assignment
      // (order.controller.js) and on transfer/merge (transferSession below).
      emitToBoards(io, restaurantId, 'table:updated', { tableId: String(table._id) });
    }

    // Respond as soon as the settle is committed. The invoice PDF build (allocates the
    // invoice number), thermal print and WhatsApp e-bill are best-effort — the block was
    // already guarded ("nothing here can break the HTTP response"); deferring it keeps that
    // posture and stops a slow print/PDF from blocking the settle response.
    res.json({ success: true, session: sessionDoc, grandTotal, luckyBill: luckyBillHit, message: luckyBillHit ? '90th Customer — this one is FREE!' : 'Bill marked paid; table is free.' });

    // K1 (#174): the session is closed — the chefs' queues must let go of its orders
    // (the spot-map branch above sets 'served' without any order:updated). Soft, deferred.
    import('../services/kitchen/closeQueueForBilling.js')
      .then(({ closeQueueForBilling }) => closeQueueForBilling({ restaurantId, sessionId: sessionDoc._id }))
      .catch((e) => console.error('[chef-queue] could not close queue entries on billing:', e.message));

    const wantPrint = req.body?.print !== false; // "Settle" sends print:false; "Settle & print" omits it
    const wantEbill = !!(req.body?.sendEbill && restaurantRow?.settings?.whatsapp?.ebillEnabled && sessionDoc.customerPhone);
    // Exposed for tests to await; production is fire-and-forget.
    res.settleSideEffects = (async () => {
      if (!wantPrint && !wantEbill) return;
      // Build the tax invoice PDF ONCE and reuse it for both the thermal print and the e-bill.
      let invoiceResult = null;
      try {
        // No offline invoice number override. This runs server-side even on replay, so it
        // takes the next number from the live GST series — the device never printed an
        // invoice during the outage, so there is no issued number to honour.
        invoiceResult = await buildInvoiceBuffer(restaurantId, String(table._id), null, String(sessionDoc._id), {});
      } catch (invErr) {
        console.error('[markBillDone] invoice build failed (settle already committed):', invErr.message);
      }
      if (wantPrint && invoiceResult) {
        try {
          const printSettings = invoiceResult.restaurant?.settings || {};
          if (printSettings.printerType && printSettings.printerType !== 'none') {
            const escBuf = buildEscPosSessionInvoice({
              restaurant: invoiceResult.restaurant,
              table: invoiceResult.table,
              orders: invoiceResult.orders,
              gstBreakdown: invoiceResult.gstBreakdown,
              invoiceNumber: invoiceResult.invoiceNumber,
              paymentInfo: invoiceResult.paymentInfo,
              billSummary: invoiceResult.billSummary,
            });
            // The bill follows the table's service area (a hall/counter), same as
            // the auto-print on punch — otherwise an AC Hall table's customer bill
            // (often THE bill, on "Settle & print") prints at the main counter.
            const { billKey } = areaPrintersFor({ serviceArea: table.floorOrWing }, invoiceResult.restaurant);
            await queuePrintJob(restaurantId, escBuf, {
              type: 'invoice',
              printerKey: billKey,
              label: `Invoice #${invoiceResult.invoiceNumber} (settle)`,
            });
          }
        } catch (printErr) {
          console.error('[markBillDone] auto-print failed (settle already committed):', printErr.message);
        }
      }
      if (wantEbill && invoiceResult?.buffer) {
        try {
          await setConsent(restaurantId, sessionDoc.customerPhone, 'in', 'settle_ebill');
          sendEbillWhatsApp({
            restaurant: { _id: restaurantId, name: restaurantName, settings: restaurantRow.settings },
            customerPhone: sessionDoc.customerPhone,
            pdfBuffer: invoiceResult.buffer,
            invoiceNumber: invoiceResult.invoiceNumber,
            total: grandTotal,
          }).catch((e) => console.error('[markBillDone] e-bill whatsapp failed:', e.message));
        } catch (e) {
          console.error('[markBillDone] e-bill build failed (settle already committed):', e.message);
        }
      }
    })();
    return;
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;

    const table = await Table.findOne({ _id: tableId, restaurantId });
    if (!table) return res.status(404).json({ error: 'Spot not found' });

    // Guard: never delete a spot with an active (open) session — settle/close it first.
    const openSession = await TableSession.findOne({
      restaurantId,
      endedAt: null,
      $or: [{ tableId: table._id }, { mergedTableIds: table._id }],
    }).lean();
    if (openSession) {
      return res.status(409).json({
        error: 'This spot has an active order. Settle or close it before deleting.',
      });
    }

    await Table.deleteOne({ _id: table._id, restaurantId });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

export async function patchSessionGuest(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const body = req.body || {};

    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const $set = {};
    if (body.customerName !== undefined) {
      const nm = String(body.customerName).trim();
      if (nm && !isValidCustomerName(nm)) return res.status(400).json({ error: 'Enter a valid name.' });
      $set.customerName = nm.slice(0, 120);
    }
    if (body.customerPhone !== undefined) {
      const ph = String(body.customerPhone).trim();
      if (ph && !isValidPhone(ph)) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      $set.customerPhone = ph.slice(0, 20);
    }

    if (Object.keys($set).length === 0) {
      return res.status(400).json({ error: 'Provide customerName and/or customerPhone' });
    }

    const session = await TableSession.findOneAndUpdate(
      { restaurantId, endedAt: null, $or: [{ tableId: table._id }, { mergedTableIds: table._id }] },
      { $set },
      { new: true }
    )
      .select('customerName customerPhone')
      .lean();

    if (!session) return res.status(404).json({ error: 'No open session for this table' });

    // The name must also land on the Customer record (Customers page) — not only the
    // session. Blank-fill so a loyalty-created, name-less customer gets named without
    // clobbering an existing real name. Best-effort: never fail the save on this.
    if (session.customerPhone) {
      try {
        await upsertCustomerContact(restaurantId, { phone: session.customerPhone, name: session.customerName });
      } catch (e) {
        console.error('[patchSessionGuest] customer contact upsert failed:', e?.message);
      }
    }

    const io = req.app.get('io');
    emitSessionBillUpdated(io, restaurantId, table._id);

    res.json({ success: true, customerName: session.customerName || '', customerPhone: session.customerPhone || '' });
  } catch (err) {
    next(err);
  }
}

export async function postManualDiscount(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const body = req.body || {};
    const discountType = body.type === 'percentage' || body.type === 'fixed' ? body.type : body.discountType;
    const value = Number(body.value);
    const reason = body.reason;
    const reasonNote = body.reasonNote != null ? String(body.reasonNote).trim().slice(0, 500) : '';
    const replaceOffer = body.replaceOffer === true;

    if (discountType !== 'percentage' && discountType !== 'fixed') {
      return res.status(400).json({ error: 'type must be percentage or fixed' });
    }
    if (!Number.isFinite(value) || value < 0) {
      return res.status(400).json({ error: 'value must be a non-negative number' });
    }
    if (discountType === 'percentage' && value > 100) {
      return res.status(400).json({ error: 'Percentage cannot exceed 100' });
    }
    if (!isManualDiscountReason(reason)) {
      return res.status(400).json({ error: 'Invalid discount reason' });
    }
    if (reason === 'other' && !reasonNote) {
      return res.status(400).json({ error: 'reasonNote is required when reason is other' });
    }

    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const session = await TableSession.findOne({
      restaurantId,
      tableId: table._id,
      endedAt: null,
    });
    if (!session) return res.status(404).json({ error: 'No open session for this table' });

    const orders = await Order.find({
      restaurantId,
      tableId: table._id,
      sessionId: session._id,
      orderType: { $in: SESSION_ORDER_TYPES },
      status: { $ne: 'cancelled' },
    })
      .select('items appliedOffer appliedCombos')
      .lean();

    let offerDiscountTotal = 0;
    for (const o of orders) {
      offerDiscountTotal += cappedOfferDiscountForOrder(o);
    }
    if (offerDiscountTotal > 0 && !replaceOffer) {
      return res.status(409).json({
        error: 'This session has offer discounts. Confirm replaceOffer: true to ignore offers for bill totals, or remove the manual discount request.',
        code: 'OFFER_DISCOUNT_PRESENT',
        offerDiscountTotal,
      });
    }

    const restaurant = await Restaurant.findById(restaurantId).select('settings.gstRatePercent').lean();
    const gstRate = restaurant?.settings?.gstRatePercent;
    const tempSession = {
      manualDiscount: {
        discountType,
        value,
        replacedOffer: replaceOffer,
      },
    };
    const breakdown = computeSessionBill(tempSession, orders, gstRate);
    const userId = req.user?.id || req.user?._id;

    session.manualDiscount = {
      discountType,
      value,
      amount: breakdown.manualDiscountAmount,
      reason,
      reasonNote: reasonNote || undefined,
      appliedBy: userId,
      appliedAt: new Date(),
      replacedOffer: replaceOffer,
    };
    await session.save();

    const io = req.app.get('io');
    emitSessionBillUpdated(io, restaurantId, table._id);

    res.json({
      success: true,
      manualDiscount: session.manualDiscount,
      billBreakdown: computeSessionBill(session.toObject(), orders, gstRate),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /:restaurantId/tables/:tableId/discount
 * Apply a discount preset from Fast POS settings. Accepts:
 *   { name, type: 'flat'|'percent', value, maxAmount? }
 * Maps flat→fixed, percent→percentage. If maxAmount is set, the computed
 * discount is capped and stored as a fixed amount so computeSessionBill
 * applies it correctly without re-computing percentage vs cap logic.
 */
export async function applyDiscountPreset(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const body = req.body || {};
    const presetName = body.name != null ? String(body.name).trim() : '';
    const rawType = body.type;
    const value = Number(body.value);
    const maxAmount = body.maxAmount != null ? Number(body.maxAmount) : null;

    // Normalise aliases: 'flat' → 'fixed', 'percent' → 'percentage'
    let discountType;
    if (rawType === 'flat' || rawType === 'fixed') discountType = 'fixed';
    else if (rawType === 'percent' || rawType === 'percentage') discountType = 'percentage';

    if (!discountType) {
      return res.status(400).json({ error: "type must be 'flat', 'fixed', 'percent', or 'percentage'" });
    }
    if (!Number.isFinite(value) || value < 0) {
      return res.status(400).json({ error: 'value must be a non-negative number' });
    }
    if (discountType === 'percentage' && value > 100) {
      return res.status(400).json({ error: 'Percentage value cannot exceed 100' });
    }
    if (maxAmount != null && (!Number.isFinite(maxAmount) || maxAmount < 0)) {
      return res.status(400).json({ error: 'maxAmount must be a non-negative number' });
    }

    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const session = await TableSession.findOne({ restaurantId, endedAt: null, $or: [{ tableId: table._id }, { mergedTableIds: table._id }] });
    if (!session) return res.status(404).json({ error: 'No open session for this table' });

    let storedDiscountType = discountType;
    let storedValue = value;

    // If maxAmount is given, compute the uncapped discount and cap it,
    // then store as a fixed amount so computeSessionBill applies it exactly.
    if (maxAmount != null && discountType === 'percentage') {
      const orders = await Order.find({
        restaurantId,
        tableId: table._id,
        sessionId: session._id,
        orderType: { $in: SESSION_ORDER_TYPES },
        status: { $ne: 'cancelled' },
      })
        .select('items')
        .lean();
      const rawSubtotal = orders.reduce((sum, o) => {
        return sum + (o.items || []).reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0);
      }, 0);
      const v = Math.min(100, Math.max(0, value));
      const uncapped = Math.round((rawSubtotal * v) / 100);
      storedDiscountType = 'fixed';
      storedValue = Math.min(uncapped, maxAmount);
    }

    session.manualDiscount = {
      discountType: storedDiscountType,
      value: storedValue,
      presetName: presetName || undefined,
      appliedBy: req.user?.id || req.user?._id,
      appliedAt: new Date(),
    };
    await session.save();

    const restaurant = await Restaurant.findById(restaurantId).select('settings.gstRatePercent').lean();
    const gstRate = restaurant?.settings?.gstRatePercent;

    const io = req.app.get('io');
    emitSessionBillUpdated(io, restaurantId, table._id);

    // Clients should call GET .../bill for the live breakdown; we don't return a computed billBreakdown here.
    res.json({
      ok: true,
      manualDiscount: session.manualDiscount,
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteManualDiscount(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const session = await TableSession.findOneAndUpdate(
      { restaurantId, endedAt: null, $or: [{ tableId: table._id }, { mergedTableIds: table._id }] },
      { $unset: { manualDiscount: 1 } },
      { new: true }
    );
    if (!session) return res.status(404).json({ error: 'No open session for this table' });

    const io = req.app.get('io');
    emitSessionBillUpdated(io, restaurantId, table._id);

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

export async function patchBillItems(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const body = req.body || {};
    const orderId = body.orderId;
    const itemIndex = Number(body.itemIndex);
    const action = body.action;
    const reason = body.reason;
    const reasonNote = body.reasonNote != null ? String(body.reasonNote).trim().slice(0, 500) : '';
    const newQty = body.newQty != null ? Number(body.newQty) : null;
    const newPrice = body.newPrice != null ? Number(body.newPrice) : null;

    if (!orderId) return res.status(400).json({ error: 'orderId is required' });
    if (!Number.isInteger(itemIndex) || itemIndex < 0) {
      return res.status(400).json({ error: 'itemIndex must be a non-negative integer' });
    }
    if (!['void', 'editQty', 'editPrice'].includes(action)) {
      return res.status(400).json({ error: 'action must be void, editQty, or editPrice' });
    }
    if (!isItemAdjustmentReason(reason)) {
      return res.status(400).json({ error: 'Invalid adjustment reason' });
    }
    if (reason === 'other' && !reasonNote) {
      return res.status(400).json({ error: 'reasonNote is required when reason is other' });
    }

    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const session = await TableSession.findOne({
      restaurantId,
      tableId: table._id,
      endedAt: null,
    }).lean();
    if (!session) return res.status(404).json({ error: 'No open session for this table' });

    const order = await Order.findOne({
      _id: orderId,
      restaurantId,
      tableId: table._id,
      sessionId: session._id,
      status: { $ne: 'cancelled' },
    });
    if (!order) return res.status(404).json({ error: 'Order not found for this table/session' });

    if (itemIndex >= order.items.length) {
      return res.status(400).json({ error: 'Invalid itemIndex' });
    }

    const userId = req.user?.id || req.user?._id;
    const now = new Date();
    const item = order.items[itemIndex];
    const prevAdj = item.billAdjustment;
    const adj =
      prevAdj && typeof prevAdj.toObject === 'function'
        ? prevAdj.toObject()
        : prevAdj
          ? { ...prevAdj }
          : {};

    if (!('originalQty' in adj)) {
      adj.originalQty = item.quantity;
      adj.originalPrice = item.price;
    }

    if (action === 'void') {
      adj.voided = true;
    } else if (action === 'editQty') {
      if (!Number.isFinite(newQty) || newQty < 1 || newQty > 999) {
        return res.status(400).json({ error: 'newQty must be between 1 and 999' });
      }
      item.quantity = Math.floor(newQty);
    } else if (action === 'editPrice') {
      if (!Number.isFinite(newPrice) || newPrice < 0 || newPrice > 1e7) {
        return res.status(400).json({ error: 'newPrice must be a valid non-negative amount' });
      }
      item.price = Math.round(newPrice * 100) / 100;
    }

    adj.adjustedBy = userId;
    adj.adjustedAt = now;
    adj.reason = reason;
    adj.reasonNote = reasonNote || undefined;
    item.billAdjustment = adj;

    order.markModified('items');

    const sessionDoc = await TableSession.findById(session._id).lean();
    const replaced = sessionDoc?.manualDiscount?.replacedOffer === true;
    // Re-bill through the tax-aware engine. This used to call
    // recomputeOrderMoneyFields, which is pre-GST by definition — so voiding or
    // editing a single line on a dine-in bill silently stripped the tax back out
    // of order.total and the bill dropped from ₹315 to ₹300.
    const restaurantForBill = await Restaurant.findById(restaurantId).select('settings.gstRatePercent').lean();
    const adjustedBill = computeSessionBill(
      replaced ? {} : (order.manualDiscount ? { manualDiscount: order.manualDiscount } : {}),
      [order.toObject ? order.toObject() : order],
      restaurantForBill?.settings?.gstRatePercent,
    );
    order.subtotal = adjustedBill.rawSubtotal;
    order.total = adjustedBill.grandTotal;
    order.roundOff = adjustedBill.roundOff;

    await order.save();

    // The edited round is part of one session bill, so re-bill the whole session
    // and redistribute — taxing each round on its own drifts from what the
    // customer is actually charged.
    await resyncSessionOrderTotals(restaurantId, session._id, restaurantForBill?.settings?.gstRatePercent);

    const io = req.app.get('io');
    await emitBillOrderUpdated(io, restaurantId, order);
    emitSessionBillUpdated(io, restaurantId, table._id);

    const ordersAll = await Order.find({
      restaurantId,
      tableId: table._id,
      sessionId: session._id,
      orderType: { $in: SESSION_ORDER_TYPES },
      status: { $ne: 'cancelled' },
    })
      .select('orderNumber items subtotal total createdAt status appliedOffer appliedCombos _id')
      .lean();
    const billBreakdown = computeSessionBill(sessionDoc, ordersAll, restaurantForBill?.settings?.gstRatePercent);

    res.json({
      success: true,
      order,
      billBreakdown,
    });
  } catch (err) {
    next(err);
  }
}

export async function getBillRequests(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const sessions = await TableSession.find({
      restaurantId,
      endedAt: null,
      billRequestedAt: { $exists: true, $ne: null },
    })
      .populate('tableId', 'tableNumber label')
      .sort({ billRequestedAt: 1 })
      .lean();
    const list = sessions.map((s) => ({
      sessionId: s._id,
      tableId: s.tableId?._id ?? s.tableId,
      tableNumber: s.tableId?.tableNumber ?? null,
      tableLabel: s.tableId?.label ?? null,
      requestedAt: s.billRequestedAt,
    }));
    res.json({ requests: list });
  } catch (err) {
    next(err);
  }
}

export async function acknowledgeBillRequest(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { sessionId } = req.params;
    const session = await TableSession.findOneAndUpdate(
      { _id: sessionId, restaurantId, endedAt: null },
      { $unset: { billRequestedAt: 1 } },
      { new: true }
    )
      .populate('tableId', 'tableNumber label')
      .lean();
    if (!session) {
      return res.status(404).json({ error: 'Bill request not found or already acknowledged' });
    }
    const io = req.app.get('io');
    if (io) {
      // Staff room — billing traffic, not board traffic.
      io.to(staffRoom(restaurantId)).emit('bill:acknowledged', {
        sessionId: session._id,
        tableId: session.tableId?._id ?? session.tableId,
        tableNumber: session.tableId?.tableNumber ?? null,
      });
    }
    try {
      await resolveByRef(io, { restaurantId, type: 'bill_asked', refId: session._id });
    } catch (e) { console.error('[notif] bill:acknowledged', e); }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function transferSession(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const { targetTableId, merge } = req.body || {};

    if (!targetTableId) {
      return res.status(400).json({ error: 'targetTableId is required' });
    }
    if (String(tableId) === String(targetTableId)) {
      return res.status(400).json({ error: 'Source and target table must be different' });
    }
    if (!mongoose.Types.ObjectId.isValid(targetTableId)) {
      return res.status(400).json({ error: 'targetTableId must be a valid id' });
    }

    const [sourceTable, targetTable] = await Promise.all([
      Table.findOne({ _id: tableId, restaurantId }).lean(),
      Table.findOne({ _id: targetTableId, restaurantId }).lean(),
    ]);
    if (!sourceTable) return res.status(404).json({ error: 'Source table not found' });
    if (!targetTable) return res.status(404).json({ error: 'Target table not found' });

    const session = await TableSession.findOne({ restaurantId, endedAt: null, $or: [{ tableId: sourceTable._id }, { mergedTableIds: sourceTable._id }] }).lean();
    if (!session) return res.status(400).json({ error: 'No open order on this table' });

    const targetSession = await TableSession.findOne({ restaurantId, endedAt: null, $or: [{ tableId: targetTable._id }, { mergedTableIds: targetTable._id }] }).lean();
    // MERGE = join tables for one seating, ONE bill. Both spots stay occupied
    // (the extra table is linked via session.mergedTableIds) and settle frees all.
    if (targetSession && merge !== true) {
      return res.status(409).json({ error: 'Target table is occupied', canMerge: true });
    }
    if (merge === true && targetSession && targetSession.payment?.status === 'paid') {
      return res.status(409).json({ error: "Target table's bill is already settled — settle this one separately or reopen it first" });
    }
    if (merge === true && targetSession && String(targetSession._id) === String(session._id)) {
      return res.status(400).json({ error: 'Those tables are already merged' });
    }

    // Merge with a FREE table: pure link — no orders move, no session closes.
    if (merge === true && !targetSession) {
      await TableSession.updateOne(
        { _id: session._id, endedAt: null },
        { $addToSet: { mergedTableIds: targetTable._id } }
      );
      const io = req.app?.get?.('io');
      if (io) {
        try {
          emitToBoards(io, restaurantId, 'order:updated', {
            sessionId: String(session._id),
            sourceTableId: String(sourceTable._id),
            targetTableId: String(targetTable._id),
            type: 'merge',
          });
        } catch (_e) { /* non-fatal */ }
      }
      return res.json({ ok: true, merged: true, linked: true, movedOrders: 0, repriced: 0, session });
    }

    const merging = merge === true; // occupied target from here on

    // Capture the moving orders' ids BEFORE the move — the zone re-price below must
    // touch only these (never the target session's existing orders).
    const movedOrderIds = await Order.find({ restaurantId, sessionId: session._id }).distinct('_id');

    if (merging) {
      // Two running seatings become one: the source's orders re-home onto the
      // target session below; the source session closes but its TABLE (and any
      // tables already linked to it) stays occupied via the target's merge links.
      await TableSession.updateOne(
        { _id: session._id, endedAt: null },
        { $set: { endedAt: new Date(), closedBy: 'merge' } }
      );
      const linkIds = [sourceTable._id, ...(session.mergedTableIds || [])];
      const patch = {};
      if (session.customerName && !targetSession.customerName) patch.customerName = session.customerName;
      if (session.customerPhone && !targetSession.customerPhone) patch.customerPhone = session.customerPhone;
      await TableSession.updateOne(
        { _id: targetSession._id },
        { $addToSet: { mergedTableIds: { $each: linkIds } }, ...(Object.keys(patch).length ? { $set: patch } : {}) }
      );
    } else {
      // Plain transfer: the whole seating moves — clear any merge links so the
      // old joined tables free up.
      await TableSession.updateOne(
        { _id: session._id, endedAt: null },
        { $set: { tableId: targetTable._id }, $unset: { mergedTableIds: 1 } }
      );
    }

    // Move the orders to the target table. Crucially, also re-tag tableType/orderType
    // to the destination's kind — otherwise a bill moved between a counter spot and a
    // dine-in table keeps its old tag and shows split across the Counter and Dine-in
    // views (looks like a duplicate/extra order). Mirrors order-creation classification.
    const isTargetCounter = targetTable.tableType === 'counter';
    const moveSet = {
      tableId: targetTable._id,
      tableNumber: targetTable.tableNumber,
      tableType: isTargetCounter ? 'counter' : (targetTable.tableType || 'dine_in'),
      orderType: isTargetCounter ? 'counter' : 'dine_in',
    };
    if (!isTargetCounter) moveSet.isTakeaway = false; // a dine-in/room seat is not takeaway
    const updateResult = await Order.updateMany(
      { restaurantId, _id: { $in: movedOrderIds } },
      // Merge: orders only re-home onto the target's bill — they keep their own
      // table tags (the group still sits at both tables). Transfer: full re-tag.
      { $set: merging ? { sessionId: targetSession._id } : moveSet }
    );

    // Zone re-pricing: only when destination zone differs from source.
    let repriced = 0;
    if (!merging && sourceTable.isAc !== targetTable.isAc) {
      const targetZone = targetTable.isAc === true ? 'ac' : null;
      const movedOrders = await Order.find({ restaurantId, _id: { $in: movedOrderIds }, status: { $ne: 'cancelled' } });
      const menuItemIds = [...new Set(
        movedOrders.flatMap((o) => (o.items || []).map((i) => i.menuItemId?.toString()).filter(Boolean)),
      )];
      const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId }).lean();
      const menuMap = new Map(menuItems.map((m) => [m._id.toString(), m]));
      const restaurantDoc = await Restaurant.findById(restaurantId).select('settings').lean();
      const gstRate = restaurantDoc?.settings?.gstRatePercent;

      for (const order of movedOrders) {
        // Re-price is best-effort per order: the session/order move already
        // committed, so a save failure here must not abort the transfer or 500
        // the response — log and continue.
        try {
        const oldTotal = order.total;
        const { changed } = repriceOrderLinesForZone(order, targetZone, menuMap, restaurantDoc);
        if (!changed) continue;
        const proxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
        const bill = computeSessionBill(proxy, [order.toObject()], gstRate);
        order.subtotal = bill.rawSubtotal;
        order.total = bill.grandTotal;
        order.markModified('items');
        await order.save();
        repriced += 1;
        await recordOrderAudit({
          req, order, action: 'transfer',
          changes: [
            { field: 'zone', from: sourceTable.isAc ? 'AC' : 'Non-AC', to: targetTable.isAc ? 'AC' : 'Non-AC' },
            { field: 'total', from: oldTotal, to: order.total },
          ],
          note: `Transfer ${sourceTable.tableNumber} → ${targetTable.tableNumber}`,
        });
        } catch (e) {
          console.warn('[transfer] re-price failed for order', order?._id?.toString(), '(non-fatal):', e?.message);
        }
      }
    }

    // Tell the kitchen the seating moved, or they plate for a table nobody is
    // sitting at. Opt-in (settings.printTableTransfer) so no outlet starts
    // getting a slip it never asked for, and fire-and-forget: a printer fault
    // must never fail a transfer that has already committed.
    try {
      const restForPrint = await Restaurant.findById(restaurantId).select('name settings').lean();
      if (restForPrint?.settings?.printTableTransfer === true) {
        // Re-queried, not reused: `movedOrders` above lives inside the
        // zone-repricing branch and does not exist on a same-zone transfer,
        // which is most of them.
        const slipOrders = await Order.find(
          { restaurantId, _id: { $in: movedOrderIds }, status: { $ne: 'cancelled' } },
        ).select('items').lean();
        const items = slipOrders.flatMap((o) => (o.items || [])
          .filter((i) => i?.billAdjustment?.voided !== true)
          .map((i) => ({ name: i.name, quantity: i.quantity, variantKey: i.variantKey, variantLabel: i.variantLabel })));
        const buf = buildEscPosTableTransfer(
          { from: sourceTable.tableNumber, to: targetTable.tableNumber, items },
          restForPrint,
        );
        queuePrintJob(restaurantId, buf, {
          type: 'kot',
          label: `Table ${sourceTable.tableNumber} moved to ${targetTable.tableNumber}`,
        }).catch((e) => console.warn('[transfer] slip not printed (non-fatal):', e?.message));
      }
    } catch (e) {
      console.warn('[transfer] slip not built (non-fatal):', e?.message);
    }

    const io = req.app?.get?.('io');
    if (io) {
      try {
        emitToBoards(io, restaurantId, 'order:updated', {
          sessionId: String(session._id),
          sourceTableId: String(sourceTable._id),
          targetTableId: String(targetTable._id),
          targetTableNumber: targetTable.tableNumber,
          type: merging ? 'merge' : 'transfer',
        });
        io.of('/customer').to(`table:${restaurantId}:${sourceTable._id}`).emit('session:closed', {
          transferredTo: targetTable.tableNumber,
        });
      } catch (_e) {
        // non-fatal
      }
    }

    return res.json({
      ok: true,
      merged: merging,
      session: merging ? targetSession : { ...session, tableId: targetTable._id },
      movedOrders: updateResult.modifiedCount,
      repriced,
    });
  } catch (err) {
    next(err);
  }
}

export async function transferPreview(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const { targetTableId } = req.body || {};
    if (!targetTableId || !mongoose.Types.ObjectId.isValid(targetTableId)) {
      return res.status(400).json({ error: 'targetTableId is required' });
    }
    const [sourceTable, targetTable] = await Promise.all([
      Table.findOne({ _id: tableId, restaurantId }).lean(),
      Table.findOne({ _id: targetTableId, restaurantId }).lean(),
    ]);
    if (!sourceTable) return res.status(404).json({ error: 'Source table not found' });
    if (!targetTable) return res.status(404).json({ error: 'Target table not found' });
    const session = await TableSession.findOne({ restaurantId, tableId: sourceTable._id, endedAt: null }).lean();
    if (!session) return res.status(400).json({ error: 'No open order on this table' });

    const orders = await Order.find({ restaurantId, sessionId: session._id, status: { $ne: 'cancelled' } }).lean();
    const restaurantDoc = await Restaurant.findById(restaurantId).select('settings').lean();
    const gstRate = restaurantDoc?.settings?.gstRatePercent;
    const totalOf = (o) => computeSessionBill(o.manualDiscount ? { manualDiscount: o.manualDiscount } : {}, [o], gstRate).grandTotal;
    const oldTotal = orders.reduce((s, o) => s + totalOf(o), 0);

    if (sourceTable.isAc === targetTable.isAc) {
      return res.json({ zoneChanged: false, targetZone: targetTable.isAc ? 'AC' : 'Non-AC', oldTotal, newTotal: oldTotal, changedLines: [] });
    }

    const targetZone = targetTable.isAc === true ? 'ac' : null;
    const menuItemIds = [...new Set(orders.flatMap((o) => (o.items || []).map((i) => i.menuItemId?.toString()).filter(Boolean)))];
    const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId }).lean();
    const menuMap = new Map(menuItems.map((m) => [m._id.toString(), m]));

    const changedLines = [];
    let newTotal = 0;
    for (const o of orders) {
      const clone = JSON.parse(JSON.stringify(o));
      const r = repriceOrderLinesForZone(clone, targetZone, menuMap, restaurantDoc);
      changedLines.push(...r.changedLines);
      newTotal += totalOf(clone);
    }
    return res.json({ zoneChanged: true, targetZone: targetTable.isAc ? 'AC' : 'Non-AC', oldTotal, newTotal, changedLines });
  } catch (err) {
    next(err);
  }
}
