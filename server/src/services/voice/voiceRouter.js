/**
 * Route a transcript to either the fast command path or the Ask-Sling brain path.
 * Pure, no I/O. The wake word ("Sling …") marks an open question; everything else
 * tries the deterministic command grammar first.
 *
 * Returns one of:
 *   { kind: 'command', intent }     -> dispatch via voiceSession.intentToAction
 *   { kind: 'question', question }  -> forward to the brain `ask` endpoint (existing
 *                                      "Ask your restaurant" flow) via brainClient
 *   { kind: 'wake' }                -> heard the wake word alone; await the rest
 *   { kind: 'unknown', text }       -> no match; ignore / re-prompt
 *   { kind: 'none' }                -> empty
 */
import { matchCommand } from './commandGrammar.js';

const WAKE_WORDS = ['sling', 'shling', 'sting', 'slink']; // wake word + common ASR near-misses

function normalize(transcript) {
  return String(transcript || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function routeUtterance(transcript) {
  const text = normalize(transcript);
  if (!text) return { kind: 'none' };

  const wake = WAKE_WORDS.find((w) => text === w || text.startsWith(`${w} `) || text.includes(` ${w} `));
  if (wake) {
    const question = text.replace(wake, '').replace(/\s+/g, ' ').trim();
    if (!question) return { kind: 'wake' };
    const inner = matchCommand(question);
    if (inner.intent) return { kind: 'command', intent: inner.intent };
    return { kind: 'question', question };
  }

  const cmd = matchCommand(text);
  if (cmd.intent) return { kind: 'command', intent: cmd.intent };
  return { kind: 'unknown', text };
}
