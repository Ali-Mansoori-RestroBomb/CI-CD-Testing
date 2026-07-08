// PARITY: keep byte-identical to client/src/utils/unitConvert.js — unit-conversion util.
// Measure families: canonical base + sub-units with factor-to-base.
const FAMILIES = [
  { base: 'kg',    aliases: ['kg','kgs','kilogram','kilograms'], sub: { g: 0.001, gram: 0.001, grams: 0.001, gm: 0.001 } },
  { base: 'litre', aliases: ['litre','litres','l','ltr','liter','liters'], sub: { ml: 0.001, millilitre: 0.001, milliliter: 0.001 } },
  { base: 'piece', aliases: ['piece','pieces','pcs','pc','nos','no'], sub: { piece: 1, pcs: 1, pc: 1 } },
];
export function normalizeUnit(u) {
  const s = String(u || '').trim().toLowerCase();
  for (const f of FAMILIES) { if (f.aliases.includes(s)) return f.base; if (s in f.sub) return s; }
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
  if (en in fam.sub) return q * fam.sub[en];       // known sub-unit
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
