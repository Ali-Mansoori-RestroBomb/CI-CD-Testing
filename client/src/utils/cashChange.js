/**
 * Cash tendered → change to return.
 *
 * La Tinns, 2026-11-16: "we do not have option of how much cash has been given
 * by [diner] and how much we need to give". The counter was doing it in their
 * head, which is where a ₹7 error comes from on a ₹493 bill paid with ₹500.
 *
 * Deliberately pure and deliberately NOT persisted. Tendered and change net to
 * exactly the bill amount, so there is nothing here the drawer or the day's cash
 * position needs to know — it is an aid for the person counting notes, and
 * storing it would add a field to every order to record arithmetic.
 *
 * All arithmetic is in PAISE as integers. The whole point of the feature is the
 * last rupee, and 500 - 493.5 in binary floating point is 6.5000000000000036.
 * See utils/money.js for the bill that proved it.
 */

/** Rupees → integer paise. Guards the .005 boundary the same way money() does. */
function toPaise(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100);
}

/**
 * Parse what someone typed into the Cash received box.
 *
 * Tolerant of how a counter actually types: "500", "₹500", "1,000", "500.50",
 * " 500 ". Rejects anything else rather than guessing — a silent 0 would show
 * "short by ₹493" under a note the customer has already handed over.
 *
 * @param {string|number} raw
 * @returns {number|null} paise, or null when there is no usable number
 */
export function parseTendered(raw) {
  if (raw == null) return null;
  const s = String(raw).replace(/[₹,\s]/g, '');
  if (s === '') return null;
  if (!/^\d*\.?\d*$/.test(s)) return null;
  if (s === '.') return null;
  const v = Number(s);
  if (!Number.isFinite(v) || v < 0) return null;
  return toPaise(v);
}

/**
 * @typedef {object} ChangeResult
 * @property {'empty'|'invalid'|'short'|'change'} state
 * @property {number} tendered  rupees, 0 when not usable
 * @property {number} change    rupees to hand back (0 unless state is 'change')
 * @property {number} shortBy   rupees still owed (0 unless state is 'short')
 */

/**
 * @param {string|number} raw      what was typed into Cash received
 * @param {number} payable         the bill total
 * @returns {ChangeResult}
 */
export function computeChange(raw, payable) {
  const base = { tendered: 0, change: 0, shortBy: 0 };
  const paise = parseTendered(raw);
  if (paise == null) {
    // An empty box is the normal starting state, not a mistake; text that
    // cannot be a number is.
    const s = raw == null ? '' : String(raw).replace(/[₹,\s]/g, '');
    return { ...base, state: s === '' ? 'empty' : 'invalid' };
  }
  const duePaise = Math.max(0, toPaise(payable) || 0);
  const tendered = paise / 100;
  if (paise < duePaise) {
    return { ...base, state: 'short', tendered, shortBy: (duePaise - paise) / 100 };
  }
  return { ...base, state: 'change', tendered, change: (paise - duePaise) / 100 };
}

/**
 * Notes a customer is likely to hand over for this bill, so the common cases are
 * one tap instead of typing.
 *
 * The exact amount first (they paid to the rupee), then the bill rounded UP to
 * the next 100 / 500 / 1000 / 2000 — roughly what the notes in an Indian wallet
 * make. Each round-up is strictly greater than the bill: on a ₹500 bill, "₹500"
 * is already the exact button, and a second ₹500 chip would be the one note the
 * customer is least likely to need change for.
 *
 * @param {number} payable
 * @param {number} [limit=4]
 * @returns {number[]} rupee amounts, ascending, each ≥ payable
 */
export function tenderSuggestions(payable, limit = 4) {
  const duePaise = toPaise(payable);
  if (!Number.isFinite(duePaise) || duePaise <= 0) return [];
  const due = duePaise / 100;
  const out = [due];
  for (const step of [100, 500, 1000, 2000]) {
    let up = Math.ceil(due / step) * step;
    if (up === due) up += step;
    if (!out.includes(up)) out.push(up);
  }
  return out.sort((a, b) => a - b).slice(0, limit);
}
