import { assertRestaurantMatch } from './stock.controller.js';
import { reportWindow } from '../../services/v2/reportWindow.js';
import { buildStockReport } from '../../services/v2/stockReport.js';
import { buildVarianceReport } from '../../services/v2/varianceReport.js';
import { buildWasteReport } from '../../services/v2/wasteReport.js';

/** 400 for an operator's date input; anything else is a real error. */
export function handleReportError(err, res, next) {
  if (err?.status === 400) return res.status(400).json({ error: err.message });
  return next(err);
}

export async function stockReport(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const win = await reportWindow(restaurantId, req.query.from, req.query.to);
    const data = await buildStockReport(restaurantId, win);
    res.json({ from: win.from, to: win.to, timezone: win.timezone, ...data });
  } catch (err) { handleReportError(err, res, next); }
}

export async function varianceReport(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { from, to } = req.query;
    const data = await buildVarianceReport(restaurantId, { from, to });
    res.json({ from, to, ...data });
  } catch (err) { handleReportError(err, res, next); }
}

export async function wasteReport(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const win = await reportWindow(restaurantId, req.query.from, req.query.to);
    const data = await buildWasteReport(restaurantId, win);
    res.json({ from: win.from, to: win.to, timezone: win.timezone, ...data });
  } catch (err) { handleReportError(err, res, next); }
}
