// Outlet Utility Bills endpoints: the bill templates, the calendar of due
// dates, and paying / skipping one month. The rules live in services/bills/;
// this file validates input, scopes everything to the URL's outlet, and maps
// service errors (which carry `.status`) onto HTTP.
import Restaurant from '../models/Restaurant.js';
import UtilityBill from '../models/UtilityBill.js';
import { businessToday, periodsAround } from '../services/bills/billSchedule.js';
import {
  ensureOccurrences, editOccurrence, listCalendar, attentionList, earlierOpenList,
} from '../services/bills/billOccurrence.service.js';
import { markPaid, markUnpaid, skipOccurrence } from '../services/bills/billPay.service.js';
import {
  createTemplate as createBillTemplate,
  updateTemplate as updateBillTemplate,
  archiveTemplate as archiveBillTemplate,
  validAmount, MAX_AMOUNT,
} from '../services/bills/billTemplate.service.js';

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** Service errors carry `.status`; anything else is a bug for the global handler. */
function fail(err, res, next) {
  if (err?.status) return res.status(err.status).json({ error: err.message });
  return next(err);
}

const actorOf = (req) => ({ id: req.user.id, name: req.user.name || req.user.email || '', role: req.user.role });

/**
 * The outlet's `_id`, its timezone, and today's BUSINESS date there (timezone
 * + settings.businessDayStart — the day the drawer calls today).
 */
async function outletToday(req) {
  const r = await Restaurant.findById(req.params.restaurantId).select('settings.timezone settings.businessDayStart').lean();
  if (!r) throw httpError(404, 'Not found');
  return { rid: r._id, todayYmd: businessToday(r), timeZone: r.settings?.timezone || 'Asia/Kolkata' };
}

/**
 * GET /bills?from=YYYY-MM&to=YYYY-MM → { occurrences, bills, todayYmd, earlierOpen }.
 * `earlierOpen` = still-open bills due before this month (the page's month
 * switcher only reaches this month and next).
 */
export async function listBills(req, res, next) {
  try {
    const { rid, todayYmd } = await outletToday(req);
    const [defFrom, defTo] = periodsAround(todayYmd);
    const from = req.query.from ?? defFrom;
    const to = req.query.to ?? defTo;
    if (!PERIOD_RE.test(String(from)) || !PERIOD_RE.test(String(to)) || from > to) {
      throw httpError(400, 'from and to must be months (YYYY-MM), from not after to');
    }
    await ensureOccurrences(rid, todayYmd);
    const [occurrences, bills, earlierOpen] = await Promise.all([
      listCalendar([rid], from, to, todayYmd),
      UtilityBill.find({ restaurantId: rid, archived: false }).sort({ name: 1 }).lean(),
      earlierOpenList([rid], defFrom, todayYmd),
    ]);
    res.json({ occurrences, bills, todayYmd, earlierOpen });
  } catch (err) { fail(err, res, next); }
}

/** GET /bills/attention → { rows } — overdue and due within 3 days. */
export async function attention(req, res, next) {
  try {
    const { rid, todayYmd } = await outletToday(req);
    await ensureOccurrences(rid, todayYmd);
    res.json({ rows: await attentionList([rid], todayYmd), todayYmd });
  } catch (err) { fail(err, res, next); }
}

/** POST /bills/templates (owner) */
export async function createTemplate(req, res, next) {
  try {
    const bill = await createBillTemplate(req.params.restaurantId, req.body || {}, actorOf(req));
    res.status(201).json({ bill });
  } catch (err) { fail(err, res, next); }
}

/** PATCH /bills/templates/:id (owner) — open occurrences follow, owner edits spared. */
export async function updateTemplate(req, res, next) {
  try {
    const bill = await updateBillTemplate(req.params.restaurantId, req.params.id, req.body || {}, actorOf(req));
    res.json({ bill });
  } catch (err) { fail(err, res, next); }
}

/**
 * POST /bills/templates/:id/archive (owner). Its open occurrences are skipped
 * and their reminders resolved — see archiveTemplate in billTemplate.service.js.
 */
export async function archiveTemplate(req, res, next) {
  try {
    const { bill, skipped } = await archiveBillTemplate(
      req.params.restaurantId, req.params.id, actorOf(req), req.app.get('io')
    );
    res.json({ bill, skipped });
  } catch (err) { fail(err, res, next); }
}

/** PATCH /bills/occurrences/:id — this month's amount and/or due date. */
export async function patchOccurrence(req, res, next) {
  try {
    const body = req.body || {};
    const input = {};
    if (Object.prototype.hasOwnProperty.call(body, 'amount')) {
      if (body.amount === null) input.amount = null;
      else {
        const n = validAmount(body.amount);
        if (n === null) throw httpError(400, `Amount must be greater than 0 and at most ${MAX_AMOUNT}`);
        input.amount = n;
      }
    }
    if (Object.prototype.hasOwnProperty.call(body, 'dueDate')) input.dueDate = body.dueDate;
    const occurrence = await editOccurrence(req.params.id, req.params.restaurantId, input, actorOf(req));
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}

/** POST /bills/occurrences/:id/pay — records exactly one Expense. */
export async function payOccurrence(req, res, next) {
  try {
    const { rid, todayYmd, timeZone } = await outletToday(req);
    const b = req.body || {};
    const result = await markPaid({
      occId: req.params.id,
      restaurantId: rid,
      actor: actorOf(req),
      via: 'outlet',
      canManage: false,
      input: {
        amount: b.amount, paidOn: b.paidOn, mode: b.mode, cashSource: b.cashSource,
        receiptUrl: b.receiptUrl, note: b.note,
      },
      todayYmd,
      timeZone,
      io: req.app.get('io'),
    });
    res.json(result);
  } catch (err) { fail(err, res, next); }
}

/** POST /bills/occurrences/:id/unpay (owner) — voids the linked Expense. */
export async function unpayOccurrence(req, res, next) {
  try {
    const occurrence = await markUnpaid({ occId: req.params.id, restaurantId: req.params.restaurantId, actor: actorOf(req) });
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}

/** POST /bills/occurrences/:id/skip (owner) */
export async function skipOne(req, res, next) {
  try {
    const occurrence = await skipOccurrence({
      occId: req.params.id, restaurantId: req.params.restaurantId, actor: actorOf(req), io: req.app.get('io'),
    });
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}
