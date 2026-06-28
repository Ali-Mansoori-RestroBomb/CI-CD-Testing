/**
 * Deterministic Hinglish kitchen-command grammar — pure, no I/O, no LLM.
 * Maps a (possibly noisy) ASR transcript to one of the fixed loop intents.
 * This is the fast, free, on-the-line path; only non-command speech (wake-word
 * questions) is routed to the brain elsewhere.
 */
const GRAMMAR = [
  { intent: 'done', phrases: ['ho gaya', 'hogaya', 'ho gya', 'ban gaya', 'bangaya', 'bn gaya', 'tayyar', 'khatam', 'done', 'ready', 'complete'] },
  { intent: 'next', phrases: ['next karo', 'next', 'agla', 'aage', 'aagey'] },
  { intent: 'repeat', phrases: ['repeat karo', 'repeat', 'phir se', 'phirse', 'dobara', 'dubara', 'wapas bolo'] },
  { intent: 'hold', phrases: ['rok do', 'rokdo', 'ruk jao', 'ruko', 'hold', 'wait', 'thodi der'] },
  { intent: 'skip', phrases: ['skip karo', 'skip', 'chhod do', 'chod do', 'chhodo', 'rehne do'] },
];

// Words that negate a "done" claim — guards against "not ready" / "ready nahi" /
// "incomplete" being mis-heard as a completion command and silently marking an order ready.
const NEGATIONS = new Set(['nahi', 'nahin', 'nai', 'not', 'mat', 'incomplete']);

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

export function matchCommand(transcript) {
  const text = normalize(transcript);
  if (!text) return { intent: null };
  const toks = text.split(' ');
  const negated = toks.some((t) => NEGATIONS.has(t));
  for (const { intent, phrases } of GRAMMAR) {
    for (const p of phrases) {
      if (phraseInTokens(p.split(' '), toks)) {
        // Never auto-complete an order under negation ("not ready", "ready nahi").
        if (intent === 'done' && negated) return { intent: null, suppressed: 'negation' };
        return { intent, matched: p };
      }
    }
  }
  return { intent: null };
}
