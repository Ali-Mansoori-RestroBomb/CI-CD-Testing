/**
 * Route a transcript to either the fast command path or the Ask-Sling brain path.
 * Pure, no I/O. The wake word ("Sling …") marks an open question; everything else
 * tries the deterministic command grammar first.
 *
 * Returns one of:
 *   { kind: 'reply', text }         -> a bare yes/no, for the screen's own pending question
 *   { kind: 'command', intent }     -> dispatch via intentToAction
 *   { kind: 'question', question }  -> forward to the brain `ask` endpoint (existing
 *                                      "Ask your restaurant" flow) via brainClient
 *   { kind: 'wake' }                -> heard the wake word alone; await the rest
 *   { kind: 'unknown', text }       -> no match; ignore / re-prompt
 *   { kind: 'none' }                -> empty
 */
import { parseAvailability } from './commandGrammar.js';
import { parseOrderStatusQuery } from './orderStatusAnswer.js';
import { matchCommand } from './commandGrammar.js';
import { parseTableReadQuery } from './tableTab.js';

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

// A yes or no on its own, however it is padded. On the floor everything unmatched
// becomes a dish to add, and the resolver is forgiving by design: "haan" came back as
// Naan and "sahi hai" as Shahi Paneer. Nobody orders by saying "haan".
const REPLY_WORDS = new Set([
  'haan', 'ha', 'haa', 'han', 'haanji', 'hanji', 'ji', 'ok', 'okay', 'yes', 'pakka', 'theek', 'thik', 'sahi', 'hai', 'done',
  'bilkul', 'achha', 'acha', 'accha', 'chalega', 'hmm', 'hm', 'na', 'nahi', 'nahin', 'nai', 'no',
  'bhai', 'bhaiya', 'yaar', 'boss', 'sir', 'madam', 'chotu', 'chhotu', 'please',
]);
const isBareReply = (text) => text.split(' ').every((w) => REPLY_WORDS.has(w) || /^h+m+$/.test(w));

export function routeUtterance(transcript, { surface = 'kitchen' } = {}) {
  const text = normalize(transcript);
  if (!text) return { kind: 'none' };
  if (surface === 'floor' && isBareReply(text)) return { kind: 'reply', text };

  // Spine pre-checks, ahead of the command loops so a narrower reading wins.
  // "table 4 ka order kitna time" must not fall through to the generic order
  // grammar, which would read it as order TAKING — one word apart, opposite
  // meanings, and the wrong one opens a cart.
  const availability = parseAvailability(text);
  if (availability) return { kind: 'availability', status: availability.status };

  // "table 4 ka total kitna hai" / "table 4 pe kya order hai" — a READ of one table's
  // bill (#267). Ahead of the status check, which would otherwise take "kitna" as
  // "how long" and answer with a cooking time.
  if (surface === 'floor') {
    const read = parseTableReadQuery(text);
    if (read) return { kind: 'command', intent: read.want === 'total' ? 'query_total' : 'query_order', table: read.tableNumber };
  }

  const statusQuery = parseOrderStatusQuery(text);
  if (statusQuery) return { kind: 'order_status', tableNumber: statusQuery.tableNumber };

  const wake = WAKE_WORDS.find((w) => text === w || text.startsWith(`${w} `) || text.includes(` ${w} `));
  if (wake) {
    const question = text.replace(wake, '').replace(/\s+/g, ' ').trim();
    if (!question) return { kind: 'wake' };
    const inner = matchCommand(question, { surface });
    if (inner.intent) return toCommand(inner);
    return { kind: 'question', question };
  }

  const cmd = matchCommand(text, { surface });
  console.log('[KDS VOICE DEBUG]', {
  transcript,
  normalized: text,
  surface,
  result: cmd,
});
  if (cmd.intent) return toCommand(cmd);
  return { kind: 'unknown', text };
}
