// Review-screen state for photo → menu extraction (spec #56 §8). Pure.
const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const without = (warnings, code) => (warnings || []).filter((w) => w !== code);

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
      return mapRows((r) => {
        if (r.rowId !== action.rowId) return r;
        const next = { ...r, [action.field]: action.value };
        if (action.field === 'price' && action.value != null) next.warnings = without(r.warnings, 'price_unreadable');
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

export function selectCommitBlockers(rows) {
  const included = rows.filter((r) => r.include);
  return {
    noPrice: included.filter((r) => r.price == null && !(r.variants?.length)).length,
    vegUnknown: included.filter((r) => typeof r.isVeg !== 'boolean').length,
  };
}

export const selectWarningCount = (rows) => rows.filter((r) => r.include && r.warnings?.length).length;

export const selectCategories = (rows) => [...new Set(rows.map((r) => r.category))].sort((a, b) => a.localeCompare(b));
