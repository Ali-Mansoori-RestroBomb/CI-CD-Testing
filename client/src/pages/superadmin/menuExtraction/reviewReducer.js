// Review-screen state for photo → menu extraction (spec #56 §8). Pure.
const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const without = (warnings, code) => (warnings || []).filter((w) => w !== code);

// Fields a reviewer may change in place (spec §8). Variant prices go through editVariant.
const EDITABLE = new Set(['name', 'category', 'price', 'isVeg', 'description']);

export const initReviewState = (rows) => ({ rows, dirty: false });

export function parsePriceInput(text) {
  const m = String(text ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  const n = m ? Number(m[0]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function reviewReducer(state, action) {
  const mapRows = (fn) => ({ rows: state.rows.map(fn), dirty: true });
  switch (action.type) {
    case 'load':
      return initReviewState(action.rows);
    case 'edit':
      if (!EDITABLE.has(action.field)) return state;
      return mapRows((r) => {
        if (r.rowId !== action.rowId) return r;
        const next = { ...r, [action.field]: action.value };
        if (action.field === 'price' && action.value != null) next.warnings = without(r.warnings, 'price_unreadable');
        return next;
      });
    case 'editVariant':
      return mapRows((r) => {
        if (r.rowId !== action.rowId || !r.variants?.[action.index]) return r;
        const variants = r.variants.map((v, i) => (i === action.index ? { ...v, price: action.value } : v));
        const next = { ...r, variants };
        if (action.value != null) next.warnings = without(r.warnings, 'price_unreadable');
        return next;
      });
    case 'toggle':
      return mapRows((r) => (r.rowId === action.rowId ? { ...r, include: !r.include } : r));
    case 'renameCategory':
      return mapRows((r) => (norm(r.category) === norm(action.from)
        ? { ...r, category: action.to, warnings: without(r.warnings, 'uncategorised') }
        : r));
    case 'setUnknownVeg':
      return mapRows((r) => (typeof r.isVeg === 'boolean' ? r : { ...r, isVeg: action.isVeg }));
    default:
      return state;
  }
}

// Keep IDENTICAL to server commitBlockers (server/src/services/menuExtraction/reviewRows.js).
const isPositive = (p) => p != null && p !== '' && Number(p) > 0;
const isPricedVariant = (v) => v != null && typeof v === 'object' && isPositive(v.price)
  && typeof v.key === 'string' && v.key !== '' && typeof v.label === 'string' && v.label !== '';
export const isPricedRow = (r) => isPositive(r.price)
  || (Array.isArray(r.variants) && r.variants.length > 0 && r.variants.every(isPricedVariant));

export function selectCommitBlockers(rows) {
  const included = rows.filter((r) => r.include);
  const seen = new Set();
  let duplicate = 0;
  for (const r of included) {
    const key = `${norm(r.category)}\u0000${norm(r.name)}`;
    if (seen.has(key)) duplicate++;
    else seen.add(key);
  }
  return {
    noPrice: included.filter((r) => !isPricedRow(r)).length,
    vegUnknown: included.filter((r) => typeof r.isVeg !== 'boolean').length,
    duplicate,
  };
}

export const selectWarningCount = (rows) => rows.filter((r) => r.include && r.warnings?.length).length;

export const selectCategories = (rows) => [...new Set(rows.map((r) => r.category))].sort((a, b) => a.localeCompare(b));
