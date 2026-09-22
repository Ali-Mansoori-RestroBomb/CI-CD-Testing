import { matchCommand } from '../commandGrammar.js';

/**
 * What a spoken answer to "ready hai?" means, or null if it is not an answer.
 *
 * Deliberately narrow. A wrong answer here marks food ready that is not, so
 * anything that is not a plain "yes, done" falls through to the ordinary POS
 * route instead: a negation ("abhi nahi hua", "nahi ho gaya") and a question
 * ("ho gaya kya?") both contain "ho gaya" and both mean something else.
 * "Not yet" is not an intent the dialog machine can act on today — the question
 * simply gets asked again — so it is not recognised here either.
 */
const NEGATION = /\b(nahi|nahin|nhi|nai|na|mat|not|no|abhi|bas|thoda|ruko|ruk)\b/i;
const QUESTION = /\?|\b(kya|kab|kitna|kaise|kidhar|kahan)\b/i;

export function replyIntent(transcript) {
  const text = String(transcript || '').trim();
  if (!text) return null;
  if (NEGATION.test(text) || QUESTION.test(text)) return null;
  return matchCommand(text, { surface: 'kitchen' }).intent === 'done' ? 'done' : null;
}
