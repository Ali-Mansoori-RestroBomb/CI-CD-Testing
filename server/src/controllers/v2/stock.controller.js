import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';

/**
 * Every v2 inventory controller starts here. Copied in shape from
 * inventory.controller.js so the two behave identically on a mismatch.
 */
export function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * 'out' | 'low' | 'ok' for one ingredient.
 *
 * A par of 0 means "no par set", not "par is zero", so such an ingredient can
 * be out but never low — otherwise every unconfigured ingredient in the outlet
 * would sit permanently in the Low-or-out group and the group would be noise.
 */
export function stockStatus(stock, par) {
  const s = Number(stock) || 0;
  const p = Number(par) || 0;
  if (s <= 0) return 'out';
  if (p > 0 && s <= p) return 'low';
  return 'ok';
}

const STATUS_RANK = { out: 0, low: 1, ok: 2 };

/**
 * GET /stock — the All stock home list.
 *
 * Low-or-out first is the whole point of the screen (spec §5.2: the stock
 * dashboard and the alerts inbox both collapse into this one group), so the
 * ordering is the server's job, not a client sort that a filter could undo.
 */
export async function listStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const docs = await Ingredient.find({ restaurantId, isActive: true })
      .select('name unit kind isPackaging stock par cost location countCadence yieldPercent '
        + 'purchaseUnit packSize packLabel supplierId suggestedPar suggestedParAt suggestedParBasis '
        + 'hsnCode gstRatePercent gstRateSource')
      .lean();

    const rows = docs.map((d) => {
      const stock = round3(d.stock);
      return {
        _id: String(d._id),
        name: d.name,
        unit: d.unit,
        kind: d.kind || 'bought',
        isPackaging: !!d.isPackaging,
        stock,
        par: round3(d.par),
        cost: Number(d.cost) || 0,
        location: d.location || 'unassigned',
        countCadence: d.countCadence || 'weekly',
        yieldPercent: Number(d.yieldPercent) || 100,
        // Buying details (Task 13) — carried through so the details sheet can
        // prefill them. Without this, "edit sends the whole form on every
        // save" (IngredientDetailsSheet's own rule) would blank an existing
        // supplier/pack on the very next unrelated save.
        purchaseUnit: d.purchaseUnit || '',
        packSize: d.packSize != null ? d.packSize : '',
        packLabel: d.packLabel || '',
        supplierId: d.supplierId ? String(d.supplierId) : null,
        // GST (spec 2026-10-05 §5.2) — carried through for the same reason as
        // the buying details above: the details sheet sends its whole form.
        hsnCode: d.hsnCode || '',
        gstRatePercent: d.gstRatePercent ?? null,
        gstRateSource: d.gstRateSource ?? null,
        // The Brain's nightly par suggestion (par_suggester.py, Growth+). The
        // client decides whether to show it; the server just reports it.
        suggestedPar: d.suggestedPar != null ? round3(d.suggestedPar) : null,
        suggestedParAt: d.suggestedParAt || null,
        suggestedParBasis: d.suggestedParBasis || null,
        // The rounded figure the page shows, not the raw float: delta writes leave
        // noise (3.0000000000000004), which put an item shown "2 kg · par 2" in OK.
        status: stockStatus(stock, round3(d.par)),
        value: round2(stock * (Number(d.cost) || 0)),
      };
    });

    rows.sort((a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      a.name.localeCompare(b.name));

    res.json({
      rows,
      summary: {
        total: rows.length,
        outCount: rows.filter((r) => r.status === 'out').length,
        lowCount: rows.filter((r) => r.status === 'low').length,
        valueOnShelf: round2(rows.reduce((sum, r) => sum + r.value, 0)),
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /stock/:ingredientId/history — the last N ledger rows.
 *
 * The count screen asks an operator to reconcile a number against a shelf. When
 * the two disagree the only useful next question is "what moved this?", and
 * Reports is two slices away. Fifty rows is a few days of a busy ingredient.
 */
export async function ingredientHistory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const limit = Math.min(Number(req.query.limit) || 50, 200);

    const rows = await StockLog.find({ restaurantId, ingredientId: req.params.ingredientId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('type quantity referenceType note createdAt performedBy')
      .lean();

    res.json({ rows });
  } catch (err) {
    next(err);
  }
}
