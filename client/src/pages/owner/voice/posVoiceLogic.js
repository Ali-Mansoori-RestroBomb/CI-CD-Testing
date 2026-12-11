// client/src/pages/owner/voice/posVoiceLogic.js
// Pure helpers for POS voice — confirm-word detection, variant answers, and turning a
// server action descriptor into a concrete cart operation. No I/O, no React.
import { foldToken, editDistanceLe } from './phoneticLite.js';

const NEGATE = new Set(['nahi', 'nahin', 'nai', 'no', 'cancel', 'cancel karo', 'ruko', 'ruk', 'mat', 'mat karo', 'rehne do', 'rahne do', 'galat']);

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const anyTokenIn = (text, set) => {
  const t = norm(text);
  if (set.has(t)) return true;
  return t.split(' ').some((w) => set.has(w));
};

// "na" opening a sentence is no ("na karo"); closing one it is a tag ("theek hai na").
const LEADING_NA = /^(na|naa|nah)(\s|$)/;
function isNegativeRaw(transcript) { return anyTokenIn(transcript, NEGATE) || LEADING_NA.test(norm(transcript)); }

const YES_WORDS = new Set([
  'haan', 'ha', 'haa', 'han', 'haanji', 'hanji', 'pakka', 'yes', 'ok', 'okay', 'confirm', 'theek', 'thik', 'sahi', 'done',
  'bilkul', 'chalega',
]);
// A nod as much as a yes: fine for a dish, not enough on its own to take money or cancel.
const CASUAL_YES = new Set(['ji', 'achha', 'acha', 'accha']);
// Words that can sit around a yes without changing what it means. Anything else in the
// sentence means it is not a yes: "karo" alone used to count, so "hold karo" answered
// a pending "punch kar doon?" with yes, and "order repeat karo" accepted a suggestion.
const YES_COMPANIONS = new Set(['hai', 'bhai', 'bhaiya', 'yaar', 'boss', 'sir', 'madam', 'chotu', 'chhotu', 'please']);
const DO_VERBS = new Set(['karo', 'kardo', 'kardijiye']);
const ADD_WORDS = new Set(['add', 'daal', 'daalo', 'dalo', 'laga', 'lagao', 'lagado', 'daaldo', 'dedo', 'le', 'lo']);

/** What "punch kar doon?" and the settle question will take beyond a plain yes. */
export const CONFIRM_PUNCH = Object.freeze(['punch', 'order', 'bhejdo', 'casual']);
export const CONFIRM_SETTLE = Object.freeze(['settle']);

// "do" also means two: "do karo" is make it two, not yes. So it only counts as part of
// the verb, joined here before anything looks at single words. A tag "na" ("theek hai
// na") goes too; "na" anywhere else means no.
const yesWords = (text) => {
  const words = norm(text)
    .replace(/\bkar do\b/g, 'kardo').replace(/\bkar dijiye\b/g, 'kardijiye')
    .replace(/\bbhej do\b/g, 'bhejdo').replace(/\bde do\b/g, 'dedo')
    .replace(/\bdaal do\b/g, 'daaldo').replace(/\blaga do\b/g, 'lagado')
    .split(' ').filter(Boolean);
  return words.length > 1 && words[words.length - 1] === 'na' ? words.slice(0, -1) : words;
};

/** Every word is yes or sits around one, and something in it actually says yes. */
function saysOnlyYes(transcript, allowed) {
  const words = yesWords(transcript);
  if (!words.length) return false;
  const known = (w) => YES_WORDS.has(w) || CASUAL_YES.has(w) || YES_COMPANIONS.has(w) || DO_VERBS.has(w) || allowed.has(w);
  if (!words.every(known)) return false;
  return words.some((w) => YES_WORDS.has(w) || DO_VERBS.has(w) || ADD_WORDS.has(w) || w === 'bhejdo'
    || (CASUAL_YES.has(w) && allowed.has('casual')));
}

/**
 * Does this answer a pending yes/no? Negatives win ("nahi kar do" is never yes).
 * `about` names what is being confirmed, so "punch karo" answers "punch kar doon?" but
 * not a pending settle.
 */
export function isAffirmative(transcript, about = []) {
  return saysOnlyYes(transcript, new Set(about)) && !isNegativeRaw(transcript);
}

const SUGGESTION_WORDS = new Set([...ADD_WORDS, 'casual']);

/** How long after Chotu says a suggestion aloud a "haan" still answers it. */
export const SUGGESTION_ANSWER_MS = 25000;

/**
 * Which pending suggestion this sentence accepts, if any (#264 bug 2).
 *
 * A dish goes on the bill only if Chotu just offered it out loud AND the sentence is
 * nothing but a yes. Being on the bubble is not an offer: a suggestion sits there for
 * as long as the cart does, and the mic hears the whole counter meanwhile, which is
 * how "Haan." in passing put a Masala Chai nobody asked for on the order.
 */
export function suggestionToAccept({ coach, askedKey, askedAt, transcript, now = Date.now() }) {
  const sug = (coach?.suggestions || []).find((x) => x.kind === 'sizeup' || x.menuItemId);
  if (!sug || !askedKey || askedKey !== sug.name) return null;
  if (!askedAt || now - askedAt > SUGGESTION_ANSWER_MS) return null;
  if (isNegativeRaw(transcript) || !saysOnlyYes(transcript, SUGGESTION_WORDS)) return null;
  return sug;
}

export function isNegative(transcript) { return isNegativeRaw(transcript); }

/** Exported for the OrderScreen add-on matcher. */
export const normSpeech = norm;

// Wake words — Sling only obeys when addressed ("chotu, table 4 ka order le").
// Fold-matched so STT spellings (chhotu/chotoo/chottu) all land. Scans the FIRST
// 3 tokens only: a mid-sentence "chotu" in ambient counter chatter must not wake
// the mic — that was the "disturbance takes multiple orders" pilot bug.
const WAKE_WORDS = new Set(['chotu', 'chhotu', 'chotoo', 'chottu', 'choto', 'sling', 'suno', 'sunno']);
const WAKE_FOLDS = new Set(['chotu', 'sling', 'suno'].map(foldToken));

// Bare table numbers on the grid ("Chaar." after a failed open) — whole-utterance
// number words ONLY, never fished out of longer speech (ambient-safety).
const NUMBER_WORDS_LITE = {
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
  che: 6, chhe: 6, cheh: 6, saat: 7, sat: 7, aath: 8, ath: 8, nau: 9, das: 10, dus: 10,
};

/** "Chaar" / "4" / "table chaar" → 4; anything longer/vaguer → null. */
export function numberFromSpeech(transcript) {
  const toks = norm(transcript).split(' ').filter(Boolean);
  if (!toks.length || toks.length > 2) return null;
  const t = toks.length === 2
    ? (['table', 'spot', 'number'].includes(toks[0]) ? toks[1] : null)
    : toks[0];
  if (!t) return null;
  if (/^\d{1,3}$/.test(t)) return parseInt(t, 10);
  return NUMBER_WORDS_LITE[t] ?? null;
}

/** → { wake, rest } — rest is the transcript after the wake word (for wake-only detection). */
const isWakeTok = (t) => WAKE_WORDS.has(t) || WAKE_FOLDS.has(foldToken(t));

export function detectWake(transcript, customWakePhrase = '') {
  const text = norm(transcript);
  const toks = text.split(' ').filter(Boolean);

  // Recognize the custom phrase before generic Chotu wake tokens.
  const custom = norm(customWakePhrase);
  if (custom) {
    const phraseTokens = custom.split(' ').filter(Boolean);
    const phraseLength = phraseTokens.length;

    // Allow natural ways of addressing the assistant.
    const allowedPrefixes = new Set([
      'suno',
      'suniye',
      'hey',
      'hello',
      'hi',
      'ok',
      'okay',
      'please',
      'zara',
    ]);

    for (let i = 0; i <= Math.min(2, toks.length - phraseLength); i++) {
      const prefixes = toks.slice(0, i);

      if (!prefixes.every((word) => allowedPrefixes.has(word))) {
        continue;
      }

      const candidate = toks.slice(i, i + phraseLength);

      if (candidate.join(' ') === custom) {
        return {
          wake: true,
          rest: toks.slice(i + phraseLength).join(' '),
          matchedPhrase: custom,
        };
      }
    }
  }

  // Preserve existing Chotu wake-word behaviour.
  const scan = Math.min(3, toks.length);

  for (let i = 0; i < scan; i++) {
    if (isWakeTok(toks[i])) {
      let j = i + 1;

      while (j < toks.length && isWakeTok(toks[j])) {
        j += 1;
      }

      return {
        wake: true,
        rest: toks.slice(j).join(' '),
        matchedPhrase: toks.slice(i, j).join(' '),
      };
    }
  }

  return {
    wake: false,
    rest: text,
    matchedPhrase: '',
  };
}

// Hindi portion words → variant-label words ("aadha kar do" answers a Half/Full ask).
export const VOICE_VARIANT_WORDS = { aadha: 'half', adha: 'half', pura: 'full', poora: 'full', chota: 'small', chhota: 'small', bada: 'large', badi: 'large' };

/**
 * Match a spoken answer against an item's priceVariants. Phonetic-aware: STT drift
 * like "Fool kar do" / "Phul" still answers a Half/Full question (fold + edit<=1).
 */
export function variantFromSpeech(item, transcript) {
  const toks = norm(transcript).split(' ').filter(Boolean).map((t) => VOICE_VARIANT_WORDS[t] || t);
  const variants = (item?.priceVariants || []).filter((v) => v && v.label);
  for (const v of variants) {
    const labelToks = norm(v.label).split(' ').filter(Boolean);
    const hit = toks.some((t) => {
      if (!(t.length >= 3 || /^\d+$/.test(t))) return false;
      return labelToks.some((lt) => {
        if (lt === t || lt.includes(t) || t.includes(lt)) return true;
        const ft = foldToken(t); const fl = foldToken(lt);
        return !!ft && !!fl && (ft === fl || editDistanceLe(ft, fl, 1));
      });
    });
    if (hit) return v;
  }
  return null;
}

// While the variant picker is armed, the staff may ask BACK instead of answering
// ("kaun se kaun se variant hai?", "kya options hai?"). That's a question — answer
// with the labels, don't count it as a failed answer.
const VARIANT_QUESTION = /\b(kya|kaun|kaunsa|kaunse|konsa|konse|which|kitne|option|options|variant|variants|batao|bata)\b/i;
export function isVariantQuestion(transcript) {
  return VARIANT_QUESTION.test(String(transcript || ''));
}

export function resolveAddAction(menuItems, action) {
  if (!action) return { kind: 'miss' };
  if (action.action === 'clarify') return { kind: 'clarify', candidates: action.candidates || [], reason: action.reason };
  if (action.action === 'add_line') {
    const item = (menuItems || []).find((m) => String(m._id) === String(action.itemId));
    if (!item) return { kind: 'miss' };
    const qty = action.qty || 1;
    if (item.priceVariants && item.priceVariants.length > 0) return { kind: 'variant', item, qty };
    return { kind: 'add', item, qty };
  }
  return { kind: 'miss' };
}

// ─── B.2 order-lifecycle helpers ──────────────────────────────────────────────

const PAY_METHOD_WORDS = {
  cash: 'cash', nakad: 'cash', nagad: 'cash', nakat: 'cash',
  upi: 'upi', gpay: 'upi', googlepay: 'upi', phonepe: 'upi', paytm: 'upi', bhim: 'upi', scan: 'upi', qr: 'upi',
  card: 'card', kaard: 'card', swipe: 'card', debit: 'card', credit: 'card',
};
const METHOD_LABEL = { cash: 'cash', upi: 'UPI', card: 'card' };

/** First spoken payment method in the utterance → 'cash' | 'upi' | 'card' | null. */
export function parsePaymentMethod(transcript) {
  for (const t of norm(transcript).split(' ')) { if (PAY_METHOD_WORDS[t]) return PAY_METHOD_WORDS[t]; }
  return null;
}

const rup = (n) => Math.round(Number(n) || 0);

/**
 * Armed settle state machine (money-safe). Pure — the caller holds `state` in a ref and
 * performs the side-effects named in the return (`settle`, `openSheet`).
 *   state: null | { step: 'method' | 'confirm', method?, tries }
 *   return: { state, say, settle?: { paymentMethod }, openSheet?: true, done?: true }
 */
export function settleTurn(state, transcript, { total = 0, methodFromAction = null } = {}) {
  if (!state) {
    if (methodFromAction) {
      return { state: { step: 'confirm', method: methodFromAction, tries: 0 }, say: `${rup(total)} rupees ${METHOD_LABEL[methodFromAction]} — settle kar doon? Haan ya na` };
    }
    return { state: { step: 'method', tries: 0 }, say: `Total ${rup(total)} rupees. Cash, UPI ya card?` };
  }
  if (isNegative(transcript)) return { state: null, say: 'Theek hai, cancel', done: true };
  if (state.step === 'method') {
    const m = parsePaymentMethod(transcript);
    if (m) return { state: { step: 'confirm', method: m, tries: 0 }, say: `${rup(total)} rupees ${METHOD_LABEL[m]} — settle kar doon? Haan ya na` };
    if ((state.tries || 0) >= 1) return { state: null, say: 'Screen pe payment select karo', openSheet: true, done: true };
    return { state: { ...state, tries: (state.tries || 0) + 1 }, say: 'Cash, UPI ya card — boliye' };
  }
  // confirm step
  if (isAffirmative(transcript, CONFIRM_SETTLE)) return { state: null, say: 'Settle ho gaya', settle: { paymentMethod: state.method }, done: true };
  return { state, say: 'Haan ya na boliye' };
}

/** Match a spoken phrase against active offers by name/label/code. */
export function resolveOfferFromSpeech(offers, phrase) {
  const p = norm(phrase);
  const list = (offers || []).filter((o) => o && (o.name || o.label || o.code));
  if (!p || !list.length) return { none: true, offers: list };
  const toks = p.split(' ').filter((t) => t.length >= 2);
  const scored = [];
  for (const o of list) {
    const hay = norm(`${o.name || ''} ${o.label || ''} ${o.code || ''}`);
    if (!hay) continue;
    if (hay.includes(p)) { scored.push({ o, s: 100 }); continue; }
    const hits = toks.filter((t) => hay.includes(t)).length;
    if (hits) scored.push({ o, s: hits });
  }
  if (!scored.length) return { none: true, offers: list };
  scored.sort((a, b) => b.s - a.s);
  if (scored.length > 1 && scored[1].s === scored[0].s) {
    return { ambiguous: true, candidates: scored.filter((x) => x.s === scored[0].s).map((x) => x.o) };
  }
  return { offer: scored[0].o };
}

/** Find the cart line best matching a spoken item phrase, or null. */
export function resolveCartLineByPhrase(cart, phrase) {
  const p = norm(phrase);
  if (!p || !cart || !cart.length) return null;
  const toks = p.split(' ').filter((t) => t.length >= 3);
  let best = null; let bestHits = 0;
  for (const line of cart) {
    const name = norm(line.name || '');
    const hits = toks.filter((t) => name.includes(t)).length;
    if (hits > bestHits) { best = line; bestHits = hits; }
  }
  return bestHits > 0 ? best : null;
}

/**
 * "Table 4 ka order cancel karo" said on another table's order screen. Without this the
 * screen would offer to cancel whatever cart is open, which is not what was asked for.
 */
export function cancelNamesOtherTable(action, tableNumber) {
  return action?.table != null && Number(action.table) !== Number(tableNumber);
}
