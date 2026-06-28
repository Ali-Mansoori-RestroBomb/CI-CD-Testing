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

function normalize(transcript) {
  return String(transcript || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchCommand(transcript) {
  const text = normalize(transcript);
  if (!text) return { intent: null };
  for (const { intent, phrases } of GRAMMAR) {
    for (const p of phrases) {
      if (text === p || text.includes(p)) return { intent, matched: p };
    }
  }
  return { intent: null };
}
