// server/src/controllers/pnlReport.controller.js
import { buildPnlReport, renderPnlCsv, renderPnlPdf } from '../services/pnl.service.js';
import PnlAdjustment from '../models/PnlAdjustment.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import Restaurant from '../models/Restaurant.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_DAYS = 366;

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function getPnlReport(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const { from, to } = req.query;
    const compare = String(req.query.compare || 'false') === 'true';
    const format = String(req.query.format || 'json').toLowerCase();
    if (!YMD.test(from || '')) return res.status(400).json({ error: 'from must be YYYY-MM-DD' });
    if (!YMD.test(to || '')) return res.status(400).json({ error: 'to must be YYYY-MM-DD' });
    if (from > to) return res.status(400).json({ error: 'from must be on or before to' });
    if ((Date.parse(to) - Date.parse(from)) / MS_PER_DAY > MAX_DAYS) {
      return res.status(400).json({ error: 'Period cannot exceed 1 year' });
    }
    if (!['json', 'csv', 'pdf'].includes(format)) return res.status(400).json({ error: 'format must be json, csv, or pdf' });

    const report = await buildPnlReport(restaurantId, from, to, { compare });
    if (format === 'csv') {
      const csv = renderPnlCsv(report);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=pnl-${from}-to-${to}.csv`);
      return res.send(csv);
    }
    if (format === 'pdf') {
      const buf = await renderPnlPdf(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=pnl-${from}-to-${to}.pdf`);
      return res.send(buf);
    }
    return res.json(report);
  } catch (err) {
    next(err);
  }
}

const ADJ_GROUPS = ['cogs', 'labour', 'operating', 'other'];

export async function createAdjustment(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const { label, amount, pnlGroup, occurredAt, note } = req.body || {};
    if (!label || typeof label !== 'string' || !label.trim()) return res.status(400).json({ error: 'label required' });
    if (!(Number(amount) > 0)) return res.status(400).json({ error: 'amount must be > 0' });
    if (!ADJ_GROUPS.includes(pnlGroup)) return res.status(400).json({ error: 'invalid pnlGroup' });
    const when = new Date(occurredAt);
    if (Number.isNaN(when.getTime())) return res.status(400).json({ error: 'invalid occurredAt' });
    const adjustment = await PnlAdjustment.create({
      restaurantId,
      occurredAt: when, label: label.trim(), amount: Number(amount), pnlGroup, note: note || '',
      recordedBy: { userId: req.user?.id, name: req.user?.name || '', role: req.user?.role || '' },
    });
    return res.status(201).json({ adjustment });
  } catch (err) { next(err); }
}

export async function listAdjustments(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();
    const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(restaurant);
    const match = { restaurantId };
    if (req.query.from && req.query.to) {
      const { start } = dateRangeInTZ(req.query.from, tz, undefined, offset);
      const { end } = dateRangeInTZ(req.query.to, tz, undefined, offset);
      match.occurredAt = { $gte: start, $lt: end };
    }
    const adjustments = await PnlAdjustment.find(match).sort({ occurredAt: -1 }).lean();
    return res.json({ adjustments });
  } catch (err) { next(err); }
}

export async function deleteAdjustment(req, res, next) {
  try {
    assertAccess(req);
    await PnlAdjustment.deleteOne({ _id: req.params.id, restaurantId: req.params.restaurantId });
    return res.json({ success: true });
  } catch (err) { next(err); }
}
