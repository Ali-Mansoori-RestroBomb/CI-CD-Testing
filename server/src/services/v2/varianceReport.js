import mongoose from 'mongoose';
import DailyStock from '../../models/v2/DailyStock.js';
import Ingredient from '../../models/v2/Ingredient.js';
import { parseRegisterDate } from '../../controllers/v2/register.controller.js';
import { bandFor } from './variance.js';
import { costsAt, loadCostBook, priceWithMixFallback } from './ingredientCost.js';
import { validateYmdRange } from './reportWindow.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const BAND_ORDER = { red: 0, amber: 1, green: 2 };

/** Theoretical vs actual over submitted registers (spec §4.1), banded 3 / 5. */
export async function buildVarianceReport(restaurantId, { from, to }) {
  validateYmdRange(from, to);
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const regs = await DailyStock.find({
    restaurantId: rid, status: 'submitted',
    date: { $gte: parseRegisterDate(from), $lte: parseRegisterDate(to) },
  }).select('entries').lean();

  const acc = new Map();
  for (const reg of regs) {
    for (const e of reg.entries || []) {
      if (e.counted === null || e.counted === undefined || !Number.isFinite(Number(e.counted))) continue;
      const id = String(e.ingredientId);
      const a = acc.get(id) || { days: 0, theoretical: 0, actualUsage: 0, amberDays: 0, redDays: 0 };
      a.days += 1;
      a.theoretical += Number(e.theoretical) || 0;
      a.actualUsage += (Number(e.opening) || 0) + (Number(e.purchases) || 0) - Number(e.counted);
      if (e.band === 'amber') a.amberDays += 1;
      if (e.band === 'red') a.redDays += 1;
      acc.set(id, a);
    }
  }
  const ids = [...acc.keys()];
  const endOfRange = new Date(parseRegisterDate(to).getTime() + 86_400_000);
  const [ings, cost, book] = await Promise.all([
    Ingredient.find({ restaurantId: rid, _id: { $in: ids } }).select('name unit').lean(),
    costsAt(rid, ids, endOfRange),
    loadCostBook(rid),
  ]);
  const byId = new Map(ings.map((i) => [String(i._id), i]));

  const totals = { varianceValue: 0, red: 0, amber: 0, green: 0 };
  const rows = [];
  for (const [id, a] of acc) {
    const theoretical = round3(a.theoretical);
    const actualUsage = round3(a.actualUsage);
    const variance = round3(actualUsage - theoretical);
    const variancePercent = theoretical === 0 ? null : round3((variance / theoretical) * 100);
    const band = bandFor(variancePercent, variance);
    // I1: a mix unpriced at end of range reads its recipe raw cost.
    const varianceValue = round2(variance * priceWithMixFallback(book, id, cost.get(id)));
    const ing = byId.get(id);
    rows.push({ ingredientId: id, name: ing?.name || 'Deleted ingredient', unit: ing?.unit || '', days: a.days,
      theoretical, actualUsage, variance, variancePercent, band, varianceValue, amberDays: a.amberDays, redDays: a.redDays });
    totals.varianceValue += varianceValue;
    totals[band] += 1;
  }
  rows.sort((x, y) => (BAND_ORDER[x.band] - BAND_ORDER[y.band]) || (Math.abs(y.varianceValue) - Math.abs(x.varianceValue)));
  totals.varianceValue = round2(totals.varianceValue);
  return { registers: regs.length, rows, totals };
}
