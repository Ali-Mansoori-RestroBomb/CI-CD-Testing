// client/src/pages/owner/voice/posVoiceLogic.js
// Pure helpers for POS voice — confirm-word detection, variant answers, and turning a
// server action descriptor into a concrete cart operation. No I/O, no React.
import { foldToken, editDistanceLe } from './phoneticLite.js';

const AFFIRM = new Set(['haan', 'haan ji', 'ha', 'haa', 'han', 'haanji', 'pakka', 'yes', 'ok', 'okay', 'confirm', 'confirm karo', 'theek', 'theek hai', 'sahi', 'kar do', 'karo', 'done']);
const NEGATE = new Set(['nahi', 'nahin', 'nai', 'no', 'cancel', 'cancel karo', 'ruko', 'ruk', 'mat', 'mat karo', 'rehne do', 'rahne do', 'galat']);

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const anyTokenIn = (text, set) => {
  const t = norm(text);
  if (set.has(t)) return true;
  return t.split(' ').some((w) => set.has(w));
};

function isNegativeRaw(transcript) { return anyTokenIn(transcript, NEGATE); }

// "nahi kar do" must never read as yes — negatives win.
export function isAffirmative(transcript) { return anyTokenIn(transcript, AFFIRM) && !isNegativeRaw(transcript); }
export function isNegative(transcript) { return isNegativeRaw(transcript); }

/** Exported for the OrderScreen add-on matcher. */
export const normSpeech = norm;

// Wake words — Sling only obeys when addressed ("chotu, table 4 ka order le").
// Fold-matched so STT spellings (chhotu/chotoo/chottu) all land. Scans the FIRST
// 3 tokens only: a mid-sentence "chotu" in ambient counter chatter must not wake
// the mic — that was the "disturbance takes multiple orders" pilot bug.
const WAKE_WORDS = new Set(['chotu', 'chhotu', 'chotoo', 'chottu', 'choto', 'sling']);
const WAKE_FOLDS = new Set(['chotu', 'sling'].map(foldToken));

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
export function detectWake(transcript) {
  const toks = norm(transcript).split(' ').filter(Boolean);
  const scan = Math.min(3, toks.length);
  for (let i = 0; i < scan; i++) {
    if (WAKE_WORDS.has(toks[i]) || WAKE_FOLDS.has(foldToken(toks[i]))) {
      return { wake: true, rest: toks.slice(i + 1).join(' ') };
    }
  }
  return { wake: false, rest: toks.join(' ') };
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
