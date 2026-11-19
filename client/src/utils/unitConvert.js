// PARITY: keep byte-identical to client/src/utils/unitConvert.js — unit-conversion util.
// Measure families: canonical base + sub-units with factor-to-base.
const FAMILIES = [
  { base: 'kg',    aliases: ['kg','kgs','kilogram','kilograms'], sub: { g: 0.001, gram: 0.001, grams: 0.001, gm: 0.001 } },
  { base: 'litre', aliases: ['litre','litres','l','ltr','liter','liters'], sub: { ml: 0.001, millilitre: 0.001, milliliter: 0.001 } },
  { base: 'piece', aliases: ['piece','pieces','pcs','pc','nos','no'], sub: { piece: 1, pcs: 1, pc: 1 } },
];
export function normalizeUnit(u) {
  const s = String(u || '').trim().toLowerCase();
  for (const f of FAMILIES) { if (f.aliases.includes(s)) return f.base; if (Object.hasOwn(f.sub, s)) return s; }
  return s;
}
function familyOf(baseUnit) {
  const n = normalizeUnit(baseUnit);
  return FAMILIES.find((f) => f.base === n) || null;
}
const _warnedUnitPairs = new Set(); // warn once per unknown (entryUnit, baseUnit) pair
export function toBaseQuantity(quantity, entryUnit, baseUnit) {
  const q = Number(quantity) || 0;
  const fam = familyOf(baseUnit);
  const en = String(entryUnit || '').trim().toLowerCase();
  if (!fam || !en) return q;                       // no family / no entry unit → as-is
  if (en === fam.base || fam.aliases.includes(en)) return q; // entry == base
  if (Object.hasOwn(fam.sub, en)) return q * fam.sub[en]; // known sub-unit
  // Unknown unit for this base (e.g. "g" against a "piece" ingredient — a data
  // mismatch). Warn ONCE per unit-pair so it doesn't flood the logs on every recompute.
  const _k = `${en}|${normalizeUnit(baseUnit)}`;
  if (!_warnedUnitPairs.has(_k)) {
    _warnedUnitPairs.add(_k);
    try { console.warn(`[unitConvert] unknown unit "${entryUnit}" for base "${baseUnit}" — using factor 1`); } catch {}
  }
  return q;                                         // unknown → factor 1, never throw
}
export function subUnitFor(baseUnit) {
  const fam = familyOf(baseUnit);
  if (!fam) return normalizeUnit(baseUnit) || String(baseUnit || '');
  if (fam.base === 'piece') return 'piece';
  return Object.keys(fam.sub)[0]; // g for kg, ml for litre
}
export function entryUnitOptions(baseUnit) {
  const fam = familyOf(baseUnit);
  if (!fam) return [normalizeUnit(baseUnit) || String(baseUnit || '')];
  if (fam.base === 'piece') return ['piece'];
  return [subUnitFor(baseUnit), fam.base]; // ['g','kg'] / ['ml','litre']
}
// Family for ANY unit — base, alias, OR sub-unit like 'g' (FAMILIES is in scope).
function _familyForUnit(u) {
  const s = normalizeUnit(u);
  return FAMILIES.find((f) => f.base === s || f.aliases.includes(s) || Object.hasOwn(f.sub, s)) || null;
}
// Factor to multiply a quantity in unit u by to get the family-base amount (g→0.001).
function _factorToBase(u) {
  const fam = _familyForUnit(u);
  if (!fam) return null;
  const s = normalizeUnit(u);
  if (fam.base === s || fam.aliases.includes(s)) return 1;
  if (Object.hasOwn(fam.sub, s)) return fam.sub[s];
  return null;
}
// Purchase-entry unit choices for an ingredient's stock unit — both the sub-unit
// AND the base for a measure family (['g','kg'] / ['ml','litre']) regardless of
// which the ingredient itself is stored in; a single option otherwise.
export function purchaseUnitOptions(unit) {
  const fam = _familyForUnit(unit);
  if (!fam) return [normalizeUnit(unit) || String(unit || '')];
  if (fam.base === 'piece') return ['piece'];
  return [Object.keys(fam.sub)[0], fam.base];
}
// Express `quantity` (given in fromUnit) in terms of toUnit — same measure family
// only; unknown / cross-family pairs fall back to the entered qty (never throws).
export function convertQuantity(quantity, fromUnit, toUnit) {
  const q = Number(quantity) || 0;
  const ff = _factorToBase(fromUnit);
  const tf = _factorToBase(toUnit);
  if (ff == null || tf == null || !tf || _familyForUnit(fromUnit) !== _familyForUnit(toUnit)) return q;
  return Math.round((q * ff / tf) * 1e6) / 1e6; // strip float noise (2/0.001 !== 2000 exactly)
}
// True when toBaseQuantity counts `entryUnit` correctly against a `baseUnit`
// stock — the base itself, or a unit of the base's family (g/kg on kg). A stock
// unit with no family (g, ml, dozen, packet…) only accepts itself or a
// same-factor synonym (gram for g): anything else falls through to factor 1
// and is miscounted silently — "1 kg" of a g ingredient deducts 1 g, "500 g"
// of a piece ingredient deducts 500 pieces. Blank means "the stock unit".
export function canConvertUnit(entryUnit, baseUnit) {
  const en = String(entryUnit || '').trim().toLowerCase();
  if (!en) return true;
  const fam = familyOf(baseUnit);
  if (fam) return en === fam.base || fam.aliases.includes(en) || Object.hasOwn(fam.sub, en);
  const b = String(baseUnit || '').trim().toLowerCase();
  if (en === b) return true;
  const fe = _familyForUnit(en);
  return !!fe && fe === _familyForUnit(b) && _factorToBase(en) != null && _factorToBase(en) === _factorToBase(b);
}
// True when switching a stock unit from `fromUnit` to `toUnit` changes nothing a
// number means — the same unit spelled differently (kg/Kgs, g/gram). Anything
// else re-reads every stored quantity, recipe line and stock figure in new units.
export function sameUnit(fromUnit, toUnit) {
  return canConvertUnit(toUnit, fromUnit) && canConvertUnit(fromUnit, toUnit)
    && toBaseQuantity(1, toUnit, fromUnit) === 1;
}
