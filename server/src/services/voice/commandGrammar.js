/**
 * Deterministic Hinglish command grammar — pure, no I/O, no LLM.
 * Surface-tagged: each intent belongs to one surface ('kitchen' | 'floor').
 * matchCommand(transcript, { surface }) matches only that surface's intents.
 * add_item is parametric (qty + item phrase), handled as a floor fallback.
 */
const GRAMMAR = [
  // Kitchen (existing — unchanged phrases)
  { intent: 'done', surface: 'kitchen', phrases: ['ho gaya', 'hogaya', 'ho gya', 'ban gaya', 'bangaya', 'bn gaya', 'tayyar', 'khatam', 'done', 'ready', 'complete'] },
  { intent: 'next', surface: 'kitchen', phrases: ['next karo', 'next', 'agla', 'aage', 'aagey'] },
  { intent: 'repeat', surface: 'kitchen', phrases: ['repeat karo', 'repeat', 'phir se', 'phirse', 'dobara', 'dubara', 'wapas bolo'] },
  { intent: 'hold', surface: 'kitchen', phrases: ['rok do', 'rokdo', 'ruk jao', 'ruko', 'hold', 'wait', 'thodi der'] },
  { intent: 'skip', surface: 'kitchen', phrases: ['skip karo', 'skip', 'chhod do', 'chod do', 'chhodo', 'rehne do'] },
  // Floor fixed commands (new — parametric add_item is handled separately below)
  { intent: 'query_total', surface: 'floor', phrases: ['total kitna hua', 'total kitna', 'kitne ka hua', 'kitna hua', 'total'] },
  { intent: 'query_order', surface: 'floor', phrases: ['kya hai order', 'order mein kya hai', 'kya kya hai'] },
  { intent: 'punch', surface: 'floor', phrases: ['punch karo', 'punch kar do', 'punch', 'kitchen bhejo', 'kitchen bhej do'] },
  { intent: 'settle', surface: 'floor', phrases: ['settle karo', 'settle', 'bill settle', 'payment le lo'] },
  { intent: 'print', surface: 'floor', phrases: ['bill nikaalo', 'bill nikaal', 'print karo', 'print', 'bill do'] },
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
