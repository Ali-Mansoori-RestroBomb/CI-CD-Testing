// client/src/pages/owner/voice/bargeIn.js
// #267 (improve 1): a captain can talk over Chotu.
//
// Before this, anything said while Chotu was speaking was dropped outright (the echo
// guard), so a captain had to wait out a long read-back before giving the next order.
// Now speech that overlaps Chotu is sent, and the transcript decides:
//   • addressed to Chotu ("chotu, table 5 ka order le") → an interruption, always;
//   • an understood command that is NOT Chotu's own words coming back through the mic
//     → an interruption;
//   • anything else — mostly Chotu hearing himself — is dropped, as before.
// An interruption stops Chotu at once, throws away what he still had queued, and the
// new command is handled straight away.
import { detectWake } from './posVoiceLogic.js';

const words = (s) => String(s || '')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, ' ')
  .split(/\s+/)
  .filter(Boolean);

/**
 * How much of what was heard is Chotu's own line. 1 = every word heard is in the line.
 * Short glue words are not evidence either way, so they are left out of both sides.
 */
const GLUE = new Set(['hai', 'hain', 'aur', 'mein', 'kar', 'karo', 'the', 'and', 'kya', 'nahi', 'abhi']);
const meaningful = (s) => words(s).filter((w) => w.length > 2 && !GLUE.has(w));

export function echoShare(heard, spoken) {
  const said = new Set(meaningful(spoken));
  const got = meaningful(heard);
  if (!got.length || !said.size) return 0;
  return got.filter((w) => said.has(w)).length / got.length;
}

// Strict on purpose: an echo misheard into a "new" command would re-add a dish (the
// pilot's add-loop). A third of the words being Chotu's already marks it as his.
export const ECHO_SHARE = 0.35;
// Actions that are not a command anyone gave: nothing understood, or a question back.
const NOT_A_COMMAND = new Set(['none', 'clarify', 'wake_only']);

/**
 * @param {{ transcript: string, action?: { action?: string }, spokenText?: string }} p
 * @returns {boolean} true when this utterance should cut Chotu off and be acted on
 */
export function isBargeIn({ transcript, action, spokenText = '' }) {
  if (!String(transcript || '').trim()) return false;
  if (detectWake(transcript).wake) return true;
  const kind = action?.action;
  if (!kind || NOT_A_COMMAND.has(kind)) return false;
  return echoShare(transcript, spokenText) < ECHO_SHARE;
}
