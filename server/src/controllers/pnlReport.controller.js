// server/src/controllers/pnlReport.controller.js
import { buildPnlReport, renderPnlCsv, renderPnlPdf } from '../services/pnl.service.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_DAYS = 366;

export async function getPnlReport(req, res, next) {
  try {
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

    const report = await buildPnlReport(req.params.restaurantId, from, to, { compare });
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
