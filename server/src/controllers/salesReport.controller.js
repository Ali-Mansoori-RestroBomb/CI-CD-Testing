import Restaurant from '../models/Restaurant.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { resolveWindow } from './todayReport.controller.js';
import { runSalesReport, REPORT_TYPES } from '../services/salesReport.service.js';

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRows = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\n');

/** Flatten a report to CSV rows per type. */
function toCsv(type, d) {
  switch (type) {
    case 'summary': {
      const rows = [['Metric', 'Value'],
        ['Orders', d.orders], ['Item sales', d.itemSales], ['Discounts', d.discounts],
        ['Charges', d.charges], ['GST collected', d.gstCollected], ['Round-off', d.roundOff], ['Net sales', d.netSales],
        ['AOV', d.aov], ['Covers', d.covers], ['Cancelled', d.cancelled], ['Cancelled amount', d.cancelledAmount],
        [], ['Payment', 'Revenue'], ...Object.entries(d.byPayment).map(([k, v]) => [k, v]),
        [], ['Channel', 'Orders', 'Revenue'], ...Object.entries(d.byChannel).map(([k, v]) => [k, v.orders, v.revenue])];
      return csvRows(rows);
    }
    case 'trend': return csvRows([['Bucket', 'Orders', 'Net sales'], ...d.series.map((s) => [s.bucket, s.orders, s.netSales])]);
    case 'hourly': return csvRows([['Hour', 'Orders', 'Net sales'], ...d.hourly.map((h) => [h.hour, h.orders, h.netSales])]);
    case 'items': {
      const rows = [['Item', 'Detail', 'Qty', 'Revenue']];
      for (const i of d.items) {
        rows.push([i.name, '', i.qty, i.revenue]);
        for (const v of (i.variants || [])) rows.push(['', `variant: ${v.variant}`, v.qty, v.revenue]);
        for (const a of (i.addons || [])) rows.push(['', `add-on: ${a.label}`, a.qty, a.revenue]);
      }
      return csvRows(rows);
    }
    case 'category': {
      const rows = [['Category', 'Item', 'Detail', 'Qty', 'Revenue']];
      for (const c of d.categories) {
        rows.push([c.category, '', '', c.qty, c.revenue]);
        for (const i of (c.items || [])) {
          rows.push(['', i.name, '', i.qty, i.revenue]);
          for (const v of (i.variants || [])) rows.push(['', '', `variant: ${v.variant}`, v.qty, v.revenue]);
          for (const a of (i.addons || [])) rows.push(['', '', `add-on: ${a.label}`, a.qty, a.revenue]);
        }
      }
      return csvRows(rows);
    }
    case 'payments': return csvRows([['Method', 'Orders', 'Revenue'], ...d.payments.map((p) => [p.method, p.orders, p.revenue])]);
    case 'channels': return csvRows([['Channel', 'Orders', 'Revenue'], ...d.byChannel.map((c) => [c.channel, c.orders, c.revenue]),
      [], ['Source', 'Orders', 'Revenue'], ...d.bySource.map((s) => [s.source, s.orders, s.revenue])]);
    case 'zones': return csvRows([
      ['Zone', 'Bills', 'Revenue', 'Avg bill', 'Share %', 'Covers'],
      ...d.byZone.map((z) => [z.label, z.orders, z.revenue, z.avgBill, z.sharePct, z.covers]),
    ]);
    default: return '';
  }
}

/** GET /restaurants/:restaurantId/reports/sales/:type?preset|from|to&format=json|csv&granularity= */
export async function getSalesReport(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user?.restaurantId?.toString() !== restaurantId) return res.status(403).json({ error: 'Forbidden' });
    const type = String(req.params.type || '').toLowerCase();
    if (!REPORT_TYPES.includes(type)) return res.status(400).json({ error: `type must be one of: ${REPORT_TYPES.join(', ')}` });
    const format = String(req.query.format || 'json').toLowerCase();
    if (!['json', 'csv'].includes(format)) return res.status(400).json({ error: 'format must be json or csv' });

    const restaurant = await Restaurant.findById(restaurantId).select('settings.timezone settings.businessDayStart segment').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const timezone = (req.query.tz && String(req.query.tz).trim()) || restaurant.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(restaurant);
    const win = resolveWindow(req.query, timezone, offset);
    if (win.error) return res.status(400).json({ error: win.error });

    const data = await runSalesReport(type, restaurantId, win.start, win.end, timezone, { granularity: req.query.granularity });

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=sales-${type}-${win.fromYmd}-to-${win.toYmd}.csv`);
      return res.send(toCsv(type, data));
    }
    return res.json({
      type,
      timezone,
      segment: restaurant.segment || null,
      meta: { from: win.fromYmd, to: win.toYmd, days: win.days, label: win.label, preset: win.preset, mode: win.mode },
      data,
    });
  } catch (err) { next(err); }
}
