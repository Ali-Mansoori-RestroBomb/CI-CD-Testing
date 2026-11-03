import { foldToken } from './phonetic.js';

/**
 * Was Chotu addressed? Same rule as detectWake in the web client's posVoiceLogic.js,
 * needed here because a server-draft turn is APPLIED on the server: a web mic with no
 * on-device wake engine sends everything it hears, and by the time the browser could
 * check the transcript the dish is already on the draft. Keep the two in step.
 *
 * Only the first three words count: a mid-sentence "chotu" in counter chatter must
 * not wake the mic.
 */
const WAKE_WORDS = new Set(['chotu', 'chhotu', 'chotoo', 'chottu', 'choto', 'sling', 'suno', 'sunno']);
const WAKE_FOLDS = new Set(['chotu', 'sling', 'suno'].map(foldToken));
const isWake = (t) => WAKE_WORDS.has(t) || WAKE_FOLDS.has(foldToken(t));

export function detectWake(transcript) {
  const words = String(transcript || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  for (let i = 0; i < Math.min(3, words.length); i++) {
    if (!isWake(words[i])) continue;
    let j = i + 1;
    while (j < words.length && isWake(words[j])) j += 1;
    return { wake: true, rest: words.slice(j).join(' ') };
  }
  return { wake: false, rest: words.join(' ') };
}
