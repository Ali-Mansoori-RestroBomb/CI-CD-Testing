import { HSN_PURCHASE_RATES, GST_RATES, HSN_TABLE_META } from '../../data/hsnPurchaseRates.js';

/**
 * GST defaults for purchased goods (spec 2026-10-05 §5.2, item #9).
 * Pure — no database. A suggestion is a starting point the owner can change;
 * nothing here ever decides a rate on a posted bill.
 */

/**
 * Whether HSN-table defaults may reach an outlet at all. Off until the owner has
 * checked every row against the CBIC schedule and set `ownerReviewed: true`;
 * `HSN_DEFAULTS_ENABLED=true` turns them on for staging only. Every consumer
 * (ingredient create, gst-suggest, prefill, the GST backfill) checks this —
 * suggestHsn itself stays pure.
 */
export function gstDefaultsEnabled() {
  return HSN_TABLE_META.ownerReviewed === true || process.env.HSN_DEFAULTS_ENABLED === 'true';
}

// Diacritics folded first so "purée" reads as "puree".
const norm = (s) => ` ${String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

// A name with any of these (whole words) is processed, not fresh: the 0%
// fresh-produce / fresh-milk rows never apply ("ginger garlic paste" is not 0%).
export const PROCESSED_WORDS = ['paste', 'puree', 'purée', 'powder', 'flakes', 'dried', 'dry', 'frozen',
  'sauce', 'masala', 'juice', 'soup', 'mayo', 'pickle', 'ketchup', 'syrup', 'jam', 'canned', 'tinned',
  'roasted', 'fried'];
const PROCESSED = PROCESSED_WORDS.map((w) => norm(w));

const hasWord = (n, words) => words.some((w) => n.includes(norm(w)));

/** Whether `row` may be suggested for the normalised name `n`. */
function eligible(row, n) {
  if (row.ratePercent === 0 && PROCESSED.some((w) => n.includes(w))) return false;
  if (row.excludeIf?.length && hasWord(n, row.excludeIf)) return false;
  return true;
}

// Longest keyword first, so "butter milk" is tried before "butter" and "milk".
const KEYWORDS = HSN_PURCHASE_RATES
  .flatMap((row) => row.keywords.map((k) => ({ k: ` ${k} `, row })))
  .sort((a, b) => b.k.length - a.k.length);

// Category names that on their own imply a default (only where unambiguous).
const CATEGORY_DEFAULTS = {
  vegetable: '0709', vegetables: '0709', veggies: '0709', sabzi: '0709',
  fruit: '0810', fruits: '0810',
};

function toSuggestion(row, matchedKeyword) {
  return {
    hsnCode: row.hsn,
    ratePercent: row.ratePercent,
    description: row.description,
    note: row.note || '',
    matchedKeyword,
  };
}

export function suggestHsn(name, category) {
  const n = norm(name);
  // Longest keyword first; an ineligible row is skipped and the next candidate tried.
  for (const { k, row } of KEYWORDS) {
    if (n.includes(k) && eligible(row, n)) return toSuggestion(row, k.trim());
  }
  const c = norm(category).trim();
  const hsn = CATEGORY_DEFAULTS[c];
  if (hsn) {
    const row = HSN_PURCHASE_RATES.find((r) => r.hsn === hsn);
    if (row && eligible(row, n)) return toSuggestion(row, null);
  }
  return null;
}

/** The single rate for an HSN code, or null when unknown or when rows disagree (e.g. 0406). */
export function rateForHsn(hsn) {
  const h = String(hsn || '');
  const rates = new Set(HSN_PURCHASE_RATES.filter((r) => h.startsWith(r.hsn)).map((r) => r.ratePercent));
  return rates.size === 1 ? [...rates][0] : null;
}

export function isValidGstRate(r) {
  if (r === null || r === undefined || r === '') return false;
  const n = Number(r);
  return Number.isFinite(n) && GST_RATES.includes(n);
}

export function isValidHsn(h) {
  return /^\d{4,8}$/.test(String(h ?? ''));
}
