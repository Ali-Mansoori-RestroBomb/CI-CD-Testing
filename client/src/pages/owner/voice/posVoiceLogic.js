// client/src/pages/owner/voice/posVoiceLogic.js
// Pure helpers for POS voice — confirm-word detection and turning a server action
// descriptor into a concrete cart operation. No I/O, no React.

const AFFIRM = new Set(['haan', 'haan ji', 'ha', 'haanji', 'yes', 'ok', 'okay', 'confirm', 'confirm karo', 'theek', 'theek hai', 'sahi', 'kar do', 'karo', 'done']);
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
