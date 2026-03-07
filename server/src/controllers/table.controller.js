import Table from '../models/Table.js';
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { generateTableToken, getQrUrlForToken, generateQRPdf, generateSingleTableQRPdf, generateWaitlistCounterQRPdf } from '../services/qr.service.js';
import { generateInvoicePdf } from '../services/invoice.service.js';
import { sendInvoiceEmail } from '../services/email.service.js';
import { printPdfToNetwork } from '../services/printer.service.js';
import { getTableLimit, hasPlanFeature } from '../config/plans.js';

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

/** Build invoice PDF and return buffer + meta. Uses current open session for table (or optional sessionId). */
async function buildInvoiceBuffer(restaurantId, tableId, orderIds = null, sessionIdParam = null) {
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
    orderType: 'dine_in',
    status: { $ne: 'cancelled' },
  };
  if (orderIds?.length) orderFilter._id = { $in: orderIds };
  const orders = await Order.find(orderFilter)
    .sort({ createdAt: 1 })
    .select('orderNumber items subtotal total createdAt status payment')
    .lean();

  const subtotalSum = orders.reduce((sum, o) => sum + (o.subtotal ?? 0), 0);
  const totalSum = orders.reduce((sum, o) => sum + (o.total ?? 0), 0);

  const restaurant = await Restaurant.findById(restaurantId)
    .select('name legalName address addressLine2 city state stateCode pincode gstin settings.gstRatePercent settings.printerType settings.printerUrl')
    .lean();
  if (!restaurant) return null;

  let gstBreakdown = null;
  const gstRate = restaurant?.settings?.gstRatePercent;
  if (gstRate != null && gstRate > 0 && subtotalSum > 0) {
    const taxableValue = subtotalSum;
    const halfRate = gstRate / 2;
    gstBreakdown = {
      taxableValue,
      cgstPercent: halfRate,
      sgstPercent: halfRate,
      cgstAmount: (taxableValue * halfRate) / 100,
      sgstAmount: (taxableValue * halfRate) / 100,
      totalTax: (taxableValue * gstRate) / 100,
      grandTotal: taxableValue + (taxableValue * gstRate) / 100,
    };
  } else {
    gstBreakdown = { taxableValue: subtotalSum, grandTotal: totalSum };
  }

  const updated = await Restaurant.findByIdAndUpdate(
    restaurantId,
    { $inc: { lastInvoiceNumber: 1 } },
    { new: true }
  ).select('lastInvoiceNumber').lean();
  const invoiceNumber = (updated?.lastInvoiceNumber ?? 0).toString().padStart(6, '0');

  // Aggregate payment info from session or orders
  let paymentInfo = null;
  if (session.payment?.status === 'paid') {
    paymentInfo = session.payment;
  } else {
    // Check if all orders are paid
    const paidOrder = orders.find((o) => o.payment?.status === 'paid');
    if (paidOrder) paymentInfo = paidOrder.payment;
  }

  const buffer = await generateInvoicePdf({
    restaurant,
    table,
    orders,
    gstBreakdown,
    invoiceNumber,
    paymentInfo,
  });

  return { buffer, invoiceNumber, table, restaurant };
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
    const tablesWithQrUrl = tables.map((t) => ({
      ...t,
      qrUrl: t.qrToken ? getQrUrlForToken(restaurantId, t.qrToken, slug) : t.qrUrl,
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
    const table = await Table.create({
      restaurantId,
      tableNumber: Number(tableNumber),
      label: label || undefined,
      isAc: isAc === true,
      ...(cap !== undefined && { capacity: cap }),
    });
    const token = generateTableToken();
    const qrUrl = getQrUrlForToken(restaurantId, token, restaurant?.slug);
    table.qrToken = token;
    table.qrUrl = qrUrl;
    await table.save();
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
        const table = await Table.create({
          restaurantId,
          tableType: 'counter',
          label: label || 'Counter Pickup',
        });
        created.push(table);
        continue;
      }
      const exists = await Table.findOne({ restaurantId, tableNumber });
      if (exists) continue;
      const cap = itemCapacity != null ? Math.max(1, Math.min(99, Number(itemCapacity) || 4)) : 4;
      const table = await Table.create({
        restaurantId,
        tableNumber,
        label: label || undefined,
        isAc: isAc === true,
        capacity: cap,
      });
      const token = generateTableToken();
      const qrUrl = getQrUrlForToken(restaurantId, token, slug);
      table.qrToken = token;
      table.qrUrl = qrUrl;
      await table.save();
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
      const table = await Table.create({
        restaurantId,
        tableNumber,
        label,
        isAc,
        capacity,
      });
      const token = generateTableToken();
      const qrUrl = getQrUrlForToken(restaurantId, token, slug);
      table.qrToken = token;
      table.qrUrl = qrUrl;
      await table.save();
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
      tableId: table._id,
      endedAt: null,
    }).lean();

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

    const orders = await Order.find({
      restaurantId,
      tableId: table._id,
      sessionId: openSession._id,
      orderType: 'dine_in',
      status: { $ne: 'cancelled' },
    })
      .sort({ createdAt: 1 })
      .select('orderNumber items subtotal total createdAt status')
      .lean();

    const subtotalSum = orders.reduce((sum, o) => sum + (o.subtotal ?? 0), 0);
    const totalSum = orders.reduce((sum, o) => sum + (o.total ?? 0), 0);

    const payload = {
      tableId: table._id,
      tableNumber: table.tableNumber,
      orders,
      subtotalSum,
      totalSum,
    };

    const restaurant = await Restaurant.findById(restaurantId).select('settings.gstRatePercent').lean();
    const gstRate = restaurant?.settings?.gstRatePercent;
    if (gstRate != null && gstRate > 0 && subtotalSum > 0) {
      const taxableValue = subtotalSum;
      const halfRate = gstRate / 2;
      const cgstAmount = (taxableValue * halfRate) / 100;
      const sgstAmount = (taxableValue * halfRate) / 100;
      const totalTax = cgstAmount + sgstAmount;
      payload.gstBreakdown = {
        taxableValue,
        cgstPercent: halfRate,
        sgstPercent: halfRate,
        cgstAmount,
        sgstAmount,
        totalTax,
        grandTotal: taxableValue + totalTax,
      };
    }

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
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId);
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
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId);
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
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId);
    if (!result) {
      return res.status(404).json({ error: 'No active session for this table. Place an order or close session first.' });
    }
    const { buffer, table, restaurant } = result;
    const printerType = restaurant?.settings?.printerType;
    const printerUrl = restaurant?.settings?.printerUrl;
    if (printerType !== 'network' || !printerUrl) {
      return res.status(400).json({
        error: 'Network printer not configured. Set printer type to "network" and printer URL in Setup.',
      });
    }
    await printPdfToNetwork(buffer, printerUrl);
    res.json({ success: true, message: 'Invoice sent to printer' });
  } catch (err) {
    next(err);
  }
}

export async function closeSession(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }
    const session = await TableSession.findOneAndUpdate(
      { restaurantId, tableId: table._id, endedAt: null },
      { $set: { endedAt: new Date(), closedBy: req.user?.id?.toString() || req.user?._id?.toString() || 'owner' } },
      { new: true }
    );
    if (!session) {
      return res.status(404).json({ error: 'No open session for this table' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
    const restaurantName = restaurant?.name ?? '';
    const io = req.app.get('io');
    if (io) {
      io.of('/customer').to(`table:${restaurantId}:${table._id}`).emit('session:closed', { restaurantName });
    }
    res.json({ success: true, session, message: 'Session closed; table is free.' });
  } catch (err) {
    next(err);
  }
}

/** Mark bill done (manual payment received) and close session. Used from table map. */
export async function markBillDone(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const table = await Table.findOne({ _id: tableId, restaurantId }).lean();
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }
    const now = new Date();
    const closedBy = req.user?.id?.toString() || req.user?._id?.toString() || 'owner';
    const session = await TableSession.findOneAndUpdate(
      { restaurantId, tableId: table._id, endedAt: null },
      {
        $set: {
          'payment.status': 'paid',
          'payment.method': 'manual',
          'payment.paidAt': now,
          endedAt: now,
          closedBy,
        },
      },
      { new: true }
    );
    if (!session) {
      return res.status(404).json({ error: 'No open session for this table' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
    const restaurantName = restaurant?.name ?? '';
    const io = req.app.get('io');
    if (io) {
      io.of('/customer').to(`table:${restaurantId}:${table._id}`).emit('session:closed', { restaurantName });
    }
    res.json({ success: true, session, message: 'Bill marked paid; table is free.' });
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
      io.to(`restaurant:${restaurantId}`).emit('bill:acknowledged', {
        sessionId: session._id,
        tableId: session.tableId?._id ?? session.tableId,
        tableNumber: session.tableId?.tableNumber ?? null,
      });
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
