/**
 * B4.2 (#208) — the digit guard: no number in model-written text that the
 * facts do not hold.
 *
 * Pure. An LLM phrases the note; this is what stops it inventing "₹45,000"
 * when the till says ₹38,420. Any miss and the composer falls back to the
 * template. Only digits are checked (number words pass, a known and accepted
 * gap), and a token like `17:10` or `38.4` must be a fact as a WHOLE: `7:40`
 * is no good just because 7 and 40 each appear somewhere. Digits in any
 * script other than ASCII and Devanagari are always offending.
 */
import { localParts } from '../clock.js';

const TOKEN = /\d[\d,.:]*\d|\d/g;
const DEVANAGARI = /[०-९]/g;

const ascii = (s) => s.replace(DEVANAGARI, (c) => String(c.charCodeAt(0) - 0x966));

/** Numeric tokens of a string, trailing `.`/`,` trimmed. */
function tokens(s) {
  return (ascii(s).match(TOKEN) || []).map((t) => t.replace(/[.,]+$/, ''));
}

/** `n` to at most `d` decimals, trailing zeros trimmed. */
const trim = (n, d) => String(Number(n.toFixed(d)));

function numberForms(n, add) {
  const a = Math.abs(n);
  add(String(a));
  add(String(Math.round(a)));
  add(Math.round(a).toLocaleString('en-IN'));
  add(Math.round(a).toLocaleString('en-US'));
  add(a.toLocaleString('en-US', { maximumFractionDigits: 20 }));
  for (const [div, max] of [[1e3, 1], [1e5, 2], [1e7, 2]]) {
    if (a < div) continue;
    for (let d = 0; d <= max; d++) {
      const x = a / div;
      add(x.toFixed(d));
      add(trim(x, d));
    }
  }
}

function dateForms(date, tz, add) {
  const { minute } = localParts(date, tz);
  const h = Math.floor(minute / 60);
  const mm = String(minute % 60).padStart(2, '0');
  const h12 = h % 12 || 12;
  for (const x of [`${h}:${mm}`, `${String(h).padStart(2, '0')}:${mm}`, `${h12}:${mm}`,
    String(h), String(h12), String(Number(localParts(date, tz).ymd.slice(8)))]) add(x);
}

/** Every numeric token the facts license. Keys are ignored; values are walked. */
export function allowedNumbers(facts, { tz }) {
  const set = new Set();
  const add = (x) => set.add(x);
  const walk = (v) => {
    if (v == null) return;
    if (v instanceof Date) { if (!Number.isNaN(v.getTime())) dateForms(v, tz, add); return; }
    if (typeof v === 'number') { if (Number.isFinite(v)) numberForms(v, add); return; }
    if (typeof v === 'string') {
      for (const t of tokens(v)) {
        add(t);
        for (const part of t.match(/\d+/g)) add(part);
      }
      return;
    }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(facts);
  return set;
}

/**
 * Strip line-start list markers `1.`/`1)` .. `max.`, only in order (1, then 2,
 * ...). Anything else at line start — `38.`, a `3.` past the item count, a
 * `2.` before any `1.` — stays and is checked like any other number.
 */
function stripMarkers(s, max) {
  if (!(max > 0)) return s;
  let next = 1;
  return s.split('\n').map((line) => {
    const m = next <= max && line.match(/^\s*(\d+)[.)]\s/);
    if (!m || Number(m[1]) !== next) return line;
    next += 1;
    return line.slice(m[0].length);
  }).join('\n');
}

/** Decimal digits that are neither ASCII nor Devanagari (after normalisation): always offending. */
const FOREIGN_DIGITS = /(?:(?![0-9])\p{Nd})+/gu;

/**
 * `{ ok, offending }`: offending is every token (as written, ASCII digits) no
 * fact holds. `maxListMarker` (default 0) is how many list markers the caller
 * expects; the composer passes the item count for a multi-item morning/monday.
 * Throws on an invalid `tz` when a Date fact is present (callers treat a throw as a fail).
 */
export function checkDigits(text, facts, { tz, maxListMarker = 0 } = {}) {
  const body = stripMarkers(ascii(String(text ?? '')), maxListMarker);
  const allowed = allowedNumbers(facts, { tz });
  const foreign = body.match(FOREIGN_DIGITS) || [];
  const offending = [...foreign, ...tokens(body).filter((t) => !allowed.has(t))];
  return { ok: offending.length === 0, offending };
}
