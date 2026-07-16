/**
 * Deterministic Hinglish command grammar — pure, no I/O, no LLM.
 * Surface-tagged: each intent belongs to one surface ('kitchen' | 'floor').
 * matchCommand(transcript, { surface }) matches only that surface's intents.
 * add_item is parametric (qty + item phrase), handled as a floor fallback.
 */
const GRAMMAR = [
  // Kitchen — "this dish is finished / move on / pause". Wide Hinglish + Hindi coverage;
  // every phrase is whole-word matched, so short words never match inside a longer one.
  { intent: 'done', surface: 'kitchen', phrases: [
    'ho gaya', 'hogaya', 'ho gya', 'hogya', 'ho gayi', 'ban gaya', 'bangaya', 'bn gaya', 'ban gayi',
    'bana diya', 'ban gaya hai', 'tayyar', 'taiyar', 'tayaar', 'ready hai', 'ready',
    'nikaal diya', 'nikal diya', 'nikaal do', 'de diya', 'bhej diya', 'ho gaya hai',
    'khatam', 'khatm', 'complete', 'completed', 'done', 'finish', 'finished', 'pura ho gaya', 'pak gaya'] },
  { intent: 'next', surface: 'kitchen', phrases: [
    'next karo', 'next', 'agla', 'aglaa', 'agla order', 'aage', 'aagey', 'aage badho', 'aage chalo', 'chalo aage', 'next dikhao'] },
  { intent: 'repeat', surface: 'kitchen', phrases: [
    'repeat karo', 'repeat', 'phir se', 'phirse', 'phir se bolo', 'dobara', 'dubara', 'dobara bolo',
    'wapas bolo', 'firse', 'ek baar phir', 'kya bola', 'kya kaha'] },
  { intent: 'hold', surface: 'kitchen', phrases: [
    'rok do', 'rokdo', 'roko', 'ruk jao', 'ruko', 'ruk', 'hold', 'hold karo', 'wait', 'wait karo',
    'thodi der', 'thodi der ruko', 'zara ruko', 'abhi ruko', 'pause'] },
  { intent: 'skip', surface: 'kitchen', phrases: [
    'skip karo', 'skip', 'chhod do', 'chod do', 'chhodo', 'chhod', 'rehne do', 'rahne do', 'chhod de', 'ignore karo', 'baad mein'] },
  // Floor — fixed commands. Parametric add_item is the fallback (handled below), so any
  // non-command speech on the floor surface becomes an item to add.
  { intent: 'query_total', surface: 'floor', phrases: [
    'total kitna hua', 'total kitna', 'kitne ka hua', 'kitna hua', 'kitne ka hai', 'total kya hai',
    'bill kitna', 'kitna paisa', 'total', 'grand total', 'amount kitna'] },
  { intent: 'query_order', surface: 'floor', phrases: [
    'kya hai order', 'order mein kya hai', 'order me kya hai', 'kya kya hai', 'kya kya liya',
    'order dikhao', 'order padho', 'kya add kiya', 'list bolo'] },
  { intent: 'punch', surface: 'floor', phrases: [
    'punch karo', 'punch kar do', 'punch', 'kitchen bhejo', 'kitchen bhej do', 'kitchen ko bhejo',
    'order laga do', 'laga do', 'lagao', 'send karo', 'send', 'kot bhejo', 'order daal do', 'daal do', 'confirm karo',
    // "punch" is frequently misheard as "paanch"/"panch" (=5). "<number> karo" is never
    // a real quantity utterance, so mapping these whole phrases to punch is safe and
    // fixes the homophone measured 2026-07-16 (don't add bare "paanch" — that IS 5).
    'paanch karo', 'panch karo', 'paunch karo', 'paanch karo'] },
  { intent: 'settle', surface: 'floor', phrases: [
    'settle karo', 'settle', 'bill settle', 'bill settle karo', 'payment le lo', 'payment ho gaya',
    'paisa le lo', 'paid', 'paid ho gaya', 'close karo', 'table close', 'settle kar do'] },
  { intent: 'print', surface: 'floor', phrases: [
    'bill nikaalo', 'bill nikaal', 'bill nikalo', 'print karo', 'print', 'print kar do',
    'bill do', 'bill de do', 'bill print', 'receipt do', 'receipt nikaalo', 'bill chhaap do'] },
];

// Words that negate a "done" claim — guards against "not ready" / "ready nahi" /
// "incomplete" being mis-heard as a completion command and silently marking an order ready.
const NEGATIONS = new Set(['nahi', 'nahin', 'nai', 'not', 'mat', 'incomplete']);

export const NUMBER_WORDS = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
  che: 6, chah: 6, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
};

function normalize(transcript) {
  return String(transcript || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Whole-word (token-sequence) match — `complete` must NOT match `incomplete`.
function phraseInTokens(phraseTokens, toks) {
  for (let i = 0; i + phraseTokens.length <= toks.length; i++) {
    let ok = true;
    for (let j = 0; j < phraseTokens.length; j++) {
      if (toks[i + j] !== phraseTokens[j]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * Parse an add-item utterance: an optional leading quantity (Hindi number word
 * or digit), then the remaining tokens as the item phrase.
 * Returns { qty, itemPhrase } or null if there is nothing to add.
 */
export function parseAddItem(tokens) {
  if (!tokens || tokens.length === 0) return null;
  let qty = 1;
  let rest = tokens;
  const first = tokens[0];
  if (NUMBER_WORDS[first] != null) {
    qty = NUMBER_WORDS[first];
    rest = tokens.slice(1);
  } else if (/^\d+$/.test(first)) {
    qty = parseInt(first, 10);
    rest = tokens.slice(1);
  }
  const itemPhrase = rest.join(' ').trim();
  if (!itemPhrase) return null;
  return { qty, itemPhrase };
}

export function matchCommand(transcript, { surface = 'kitchen' } = {}) {
  const text = normalize(transcript);
  if (!text) return { intent: null };
  const toks = text.split(' ');
  const negated = toks.some((t) => NEGATIONS.has(t));
  for (const { intent, surface: s, phrases } of GRAMMAR) {
    if (s !== surface) continue;
    for (const p of phrases) {
      if (phraseInTokens(p.split(' '), toks)) {
        // Never auto-complete an order under negation ("not ready", "ready nahi").
        if (intent === 'done' && negated) return { intent: null, suppressed: 'negation' };
        return { intent, matched: p };
      }
    }
  }
  // Floor-only parametric fallback: treat leftover speech as an item to add.
  if (surface === 'floor') {
    const parsed = parseAddItem(toks);
    if (parsed) return { intent: 'add_item', qty: parsed.qty, itemPhrase: parsed.itemPhrase };
  }
  return { intent: null };
}
