import RestaurantGroup from '../models/RestaurantGroup.js';
import { forEachBranch } from '../services/groupFanout.js';
import { buildPnlReport } from '../services/pnl.service.js';

async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId);
}
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const marginPct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 10000) / 100 : 0);

export async function getGroupPnl(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const f = from || today, t = to || from || today;
    const rows = await forEachBranch(group, async (rst) => {
      const rep = await buildPnlReport(rst._id, f, t);
      return rep.current;
    });
    const combined = { revenue: 0, cogs: 0, grossProfit: 0, labour: 0, operating: 0, netProfit: 0 };
    const branches = rows.map((row) => {
      const c = row.value;
      const live = !row.error && !!c;
      const revenue = c?.netSales || 0;
      if (c) { combined.revenue += revenue; combined.cogs += c.cogs || 0; combined.grossProfit += c.grossProfit || 0; combined.labour += c.labour || 0; combined.operating += c.operating || 0; combined.netProfit += c.netProfit || 0; }
      return { restaurantId: row.restaurantId, name: row.name, access: row.access, live, revenue: r2(revenue), cogs: r2(c?.cogs), grossProfit: r2(c?.grossProfit), netProfit: r2(c?.netProfit), netMarginPct: marginPct(c?.netProfit, revenue), foodCostPct: marginPct(c?.cogs, revenue) };
    });
    for (const k of Object.keys(combined)) combined[k] = r2(combined[k]);
    combined.grossMarginPct = marginPct(combined.grossProfit, combined.revenue);
    combined.netMarginPct = marginPct(combined.netProfit, combined.revenue);
    combined.foodCostPct = marginPct(combined.cogs, combined.revenue);
    res.json({ range: { from, to }, combined, branches });
  } catch (err) { next(err); }
}
