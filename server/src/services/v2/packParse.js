/**
 * Pack text on a bill line → how much stock ONE billed unit holds (spec §7
 * step 4). Pure. "1L x 12" → 12 litre; "200g (Pack of 2)" → 0.4 kg.
 * Returns null rather than guessing; the caller then asks a person.
 */

const FAMILY = {
  kg: ['kg', 1], kgs: ['kg', 1], kilo: ['kg', 1], kilogram: ['kg', 1], kilograms: ['kg', 1],
  g: ['kg', 0.001], gm: ['kg', 0.001], gms: ['kg', 0.001], gr: ['kg', 0.001], gram: ['kg', 0.001], grams: ['kg', 0.001],
  l: ['litre', 1], lt: ['litre', 1], ltr: ['litre', 1], ltrs: ['litre', 1], litre: ['litre', 1], litres: ['litre', 1], liter: ['litre', 1], liters: ['litre', 1],
  ml: ['litre', 0.001], millilitre: ['litre', 0.001], milliliter: ['litre', 0.001],
  pc: ['piece', 1], pcs: ['piece', 1], piece: ['piece', 1], pieces: ['piece', 1], nos: ['piece', 1], no: ['piece', 1],
};

export function unitFamily(unit) {
  const f = FAMILY[String(unit ?? '').trim().toLowerCase().replace(/\.$/, '')];
  return f ? { base: f[0], factor: f[1] } : null;
}

const r6 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;

export function toIngredientUnit(qty, baseUnit, ingredientUnit) {
  const target = unitFamily(ingredientUnit);
  if (!target || target.base !== baseUnit) return null;
  return r6(qty / target.factor);
}

// Longest alternatives first so "ltrs" is not read as "l" + "trs".
const UNIT_RE = '(kilograms|kilogram|kilo|kgs|kg|grams|gram|gms|gm|gr|g|millilitre|milliliter|ml|litres|liters|litre|liter|ltrs|ltr|lt|l|pieces|piece|pcs|pc|nos)';
const SIZE = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${UNIT_RE}(?![a-z])`, 'i');

export function hasMultiplier(text) {
  const s = String(text ?? '').toLowerCase().replace(/×/g, 'x');
  return /\d\s*[a-z]*\s*[x*]\s*\d/.test(s) || /pack\s*of\s*\d/.test(s);
}

export function parsePack(text) {
  const s = String(text ?? '').toLowerCase().replace(/×/g, 'x');
  const m = SIZE.exec(s);
  if (!m) return null;
  const fam = unitFamily(m[2]);
  if (!fam) return null;
  let count = 1;
  const after = s.slice(m.index + m[0].length);
  const before = s.slice(0, m.index);
  const mulAfter = /^\s*[x*]\s*(\d+)(?!\d)(?!\s*(?:g|kg|ml|l)\b)/.exec(after);
  const mulBefore = /(\d+)\s*[x*]\s*$/.exec(before);
  const packOf = /pack\s*of\s*(\d+)/.exec(s);

  // If mulAfter didn't match due to a trailing unit, it's ambiguous (e.g., "x 12 l")
  if (!mulAfter) {
    const potentialMulAfter = /^\s*[x*]\s*(\d+)/.exec(after);
    if (potentialMulAfter) {
      // There's an x pattern; check if it's followed by a unit
      const afterPotential = after.slice(potentialMulAfter.index + potentialMulAfter[0].length);
      if (/^\s*(?:kg|kgs|kilo|kilogram|kilograms|g|gm|gms|gr|gram|grams|l|lt|ltr|ltrs|litre|litres|liter|liters|ml|millilitre|milliliter|pc|pcs|piece|pieces|nos|no)\b/.test(afterPotential)) {
        return null; // Ambiguous: x N followed by a unit
      }
    }
  }

  // Count how many multiplier types are present
  let multiplierCount = (mulAfter ? 1 : 0) + (mulBefore ? 1 : 0) + (packOf ? 1 : 0);

  // Check for additional multipliers beyond the first found
  // E.g., "70g x 12 x 4" has two x patterns, or "500ml x 20 (Pack of 2)" has both x and pack of
  if (mulAfter) {
    // Check if there's another x/*/pack-of pattern after the first multiplier
    const afterMultiplier = after.slice(mulAfter.index + mulAfter[0].length);
    if (/[x*]\s*\d|pack\s*of\s*\d/.test(afterMultiplier)) {
      return null; // Multiple multipliers detected
    }
  }

  if (multiplierCount > 1) return null;

  if (mulAfter) count = Number(mulAfter[1]);
  else if (mulBefore) count = Number(mulBefore[1]);
  else if (packOf) count = Number(packOf[1]);
  return { qty: r6(Number(m[1]) * fam.factor * count), unit: fam.base };
}
