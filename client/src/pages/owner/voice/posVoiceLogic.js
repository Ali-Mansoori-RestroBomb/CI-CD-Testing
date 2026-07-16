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
