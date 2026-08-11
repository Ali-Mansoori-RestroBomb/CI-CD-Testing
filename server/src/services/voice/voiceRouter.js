/**
 * Route a transcript to either the fast command path or the Ask-Sling brain path.
 * Pure, no I/O. The wake word ("Sling …") marks an open question; everything else
 * tries the deterministic command grammar first.
 *
 * Returns one of:
 *   { kind: 'command', intent }     -> dispatch via intentToAction
 *   { kind: 'question', question }  -> forward to the brain `ask` endpoint (existing
 *                                      "Ask your restaurant" flow) via brainClient
 *   { kind: 'wake' }                -> heard the wake word alone; await the rest
 *   { kind: 'unknown', text }       -> no match; ignore / re-prompt
 *   { kind: 'none' }                -> empty
 */
import { matchCommand } from './commandGrammar.js';

const WAKE_WORDS = ['sling', 'shling', 'sting', 'slink']; // wake word + common ASR near-misses

// Build the command result, carrying any parametric fields (add_item / remove_item /
// query_category) but never the internal `matched` debug field (keeps fixed-command
// output shape stable).
function toCommand(cmd) {
  const out = { kind: 'command', intent: cmd.intent };
  if (cmd.qty != null) out.qty = cmd.qty;
  if (cmd.itemPhrase != null) out.itemPhrase = cmd.itemPhrase;
  if (cmd.items != null) out.items = cmd.items;
  if (cmd.table != null) out.table = cmd.table;
  if (cmd.name != null) out.name = cmd.name;
  if (cmd.phone != null) out.phone = cmd.phone;
  if (cmd.thenText != null) out.thenText = cmd.thenText; // "table 4 pe <command>" compound
  if (cmd.method != null) out.method = cmd.method; // "cash se settle karo"
  if (cmd.target != null) out.target = cmd.target; // remove_item target:'last'
  if (cmd.note != null) out.note = cmd.note; // "pizza mein pyaaz mat"
  return out;
}

function normalize(transcript) {
  return String(transcript || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function routeUtterance(transcript, { surface = 'kitchen' } = {}) {
  const text = normalize(transcript);
  if (!text) return { kind: 'none' };

  const wake = WAKE_WORDS.find((w) => text === w || text.startsWith(`${w} `) || text.includes(` ${w} `));
  if (wake) {
    const question = text.replace(wake, '').replace(/\s+/g, ' ').trim();
    if (!question) return { kind: 'wake' };
    const inner = matchCommand(question, { surface });
    if (inner.intent) return toCommand(inner);
    return { kind: 'question', question };
  }

  const cmd = matchCommand(text, { surface });
  if (cmd.intent) return toCommand(cmd);
  return { kind: 'unknown', text };
}
