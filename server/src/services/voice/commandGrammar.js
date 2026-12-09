/**
 * Deterministic Hinglish command grammar — pure, no I/O, no LLM.
 * Surface-tagged: each intent belongs to one surface ('kitchen' | 'floor').
 * matchCommand(transcript, { surface }) matches only that surface's intents.
 * Matching runs literal first, then a phonetic pass (so accent/spelling variants
 * match without listing them all). add_item is the floor fallback.
 */
import { foldTokens } from './phonetic.js';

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
  {
  intent: 'repeat_order',
  surface: 'floor',
  phrases: [
    'repeat order',
    'repeat the order',
    'repeat my order',
    'order repeat',
    'order dobara bolo',
    'order phir se bolo',
    'cart repeat karo',
    'cart dobara bolo'
  ]
},
  { intent: 'query_total', surface: 'floor', phrases: [
    'total kitna hua', 'total kitna', 'kitne ka hua', 'kitna hua', 'kitne ka hai', 'total kya hai',
    'bill kitna', 'kitna paisa', 'total', 'grand total', 'amount kitna'] },
  { intent: 'query_order', surface: 'floor', phrases: [
    'kya hai order', 'order mein kya hai', 'order me kya hai', 'kya kya hai', 'kya kya liya',
    'order dikhao', 'order padho', 'kya add kiya', 'list bolo'] },
  { intent: 'punch', surface: 'floor', phrases: [
    'punch karo', 'punch kar do', 'punch', 'kitchen bhejo', 'kitchen bhej do', 'kitchen ko bhejo',
    'order laga do', 'laga do', 'lagao', 'send karo', 'send', 'kot bhejo', 'order daal do', 'daal do', 'confirm karo'] },
  { intent: 'settle', surface: 'floor', phrases: [
    'settle karo', 'settle', 'bill settle', 'bill settle karo', 'payment le lo', 'payment ho gaya',
    'paisa le lo', 'paid', 'paid ho gaya', 'close karo', 'table close', 'settle kar do'] },
  { intent: 'print', surface: 'floor', phrases: [
    'bill nikaalo', 'bill nikaal', 'bill nikalo', 'print karo', 'print', 'print kar do',
    'bill do', 'bill de do', 'bill print', 'receipt do', 'receipt nikaalo', 'bill chhaap do'] },
  { intent: 'hold_order', surface: 'floor', phrases: [
    'hold karo', 'hold kar do', 'hold pe rakho', 'hold pe daalo', 'order hold karo',
    'park karo', 'park kar do', 'hold'] },
  { intent: 'mode_dinein', surface: 'floor', phrases: [
    'dine in', 'dine in karo', 'dine in kar do', 'dinein', 'yahin khayenge', 'table pe hi'] },
  { intent: 'mode_takeaway', surface: 'floor', phrases: [
    'takeaway', 'takeaway karo', 'takeaway kar do', 'takeaway banao', 'parcel', 'parcel karo',
    'parcel kar do', 'pack karo', 'pack kar do', 'pack kar dena'] },
  { intent: 'mode_delivery', surface: 'floor', phrases: [
    'delivery', 'delivery karo', 'delivery kar do', 'delivery banao', 'home delivery'] },
];

// Pre-fold every grammar phrase's tokens once, so the phonetic pass is a plain
// token-sequence compare (no per-call folding of the whole grammar).
const FOLDED_GRAMMAR = GRAMMAR.map((g) => ({
  intent: g.intent,
  surface: g.surface,
  source: g.phrases,
  literal: g.phrases.map((p) => p.split(' ')),
  phonetic: g.phrases.map((p) => foldTokens(p.split(' '))),
}));

// Words that negate a "done" claim — guards against "not ready" / "ready nahi" /
// "incomplete" being mis-heard as a completion command and silently marking an order ready.
const NEGATIONS = new Set(['nahi', 'nahin', 'nai', 'not', 'mat', 'incomplete']);

export const NUMBER_WORDS = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
  che: 6, chah: 6, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
};

// "punch" is frequently misheard as "paanch"/"panch" (=5). Mapping these to punch is
// only safe as a WHOLE utterance — buried inside a longer phrase ("roti paanch karo" =
// "make it 5 rotis") they are a real quantity, not a punch. Matched by exact equality,
// never as a subsequence. (Measured 2026-07-16.)
const PUNCH_HOMOPHONES = new Set(['paanch karo', 'panch karo', 'paunch karo', 'bunch karo', 'bunch kar do', 'order bunch kar do', 'order bunch karo']);

// Trailing imperative verbs stripped before quantity parsing, so "roti paanch karo"
// reduces to "roti paanch". NOT including bare 'do'/'de' — 'do' is also the number 2,
// and trailing "…do" almost always means "give" (menuIndex strips it as filler).
const TRAILING_VERBS = new Set(['karo', 'kardo', 'kar', 'dedo', 'dijiye', 'lao', 'lana', 'chahiye', 'chaiye', 'add', 'kara', 'karde', 'krdo', 'dena', 'lagao']);

// Two-token imperatives stripped as a UNIT ("paneer sizzler chaar KAR DO") — bare 'do'
// is protected as the number 2, but inside these bigrams it is unambiguously the verb.

const TRAILING_VERB_BIGRAMS = [
  ['kar', 'do'], ['kar', 'de'], ['de', 'do'], ['kar', 'dena'], ['de', 'dena'],
  ['kar', 'dijiye'], ['bana', 'do'],
  ['add', 'karo'], ['add', 'kar'], ['kara', 'de'], ['kara', 'do'],
  ['daal', 'de'], ['add', 'kardo'], ['laga', 'do'], ['daal', 'do'],
];


// Leading acknowledgement/filler words ("HAA 1 barbeque chicken add kar do") — stripped
// from the FRONT of floor utterances before parsing. Bare "haan" still works for the
// armed confirm flows (those read the raw transcript client-side, not this parse).
const LEADING_FILLERS = new Set(['haa', 'haan', 'ha', 'han', 'haanji', 'yes', 'ok', 'okay', 'to', 'toh', 'acha', 'accha', 'achha', 'bhai', 'boss', 'phir', 'aur', 'theek', 'hai', 'jaldi', 'pakka', 'chalo', 'chhotu', 'chotu', 'chotoo', 'chottu', 'choto', 'sling']);

// Trailing remove-phrases: "<item> nikaal do / hata do / cancel karo" → remove_item.
// Without this, a REMOVE request falls into the add_item fallback and ADDS the item.
const REMOVE_TRAILERS = [
  ['nikaal', 'do'], ['nikal', 'do'], ['nikaalo'], ['nikalo'], ['nikaal', 'de'], ['nikaal'], ['nikal'],
  ['hata', 'do'], ['hatado'], ['hatao'], ['hata', 'de'], ['hata'], ['kaat', 'do'], ['kat', 'do'],
  ['cancel', 'karo'], ['cancel', 'kar', 'do'], ['cancel'], ['remove', 'karo'], ['remove'],
];

// "<item> mein kya variant hai?" → query_variants (speak the item's Half/Full/... labels).
const VARIANT_QUESTION_TAILS = [
  ['mein', 'kya', 'variant', 'hai'], ['me', 'kya', 'variant', 'hai'],
  ['mein', 'kya', 'variants', 'hai'], ['me', 'kya', 'variants', 'hai'],
  ['ka', 'kya', 'variant', 'hai'], ['ka', 'variant', 'kya', 'hai'],
  ['ke', 'variant', 'kya', 'hai'], ['mein', 'kaunsa', 'variant', 'hai'],
];

// "<category> mein kya kya hai?" question tails → query_category with the leading phrase.
const CATEGORY_QUESTION_TAILS = [
  ['mein', 'kya', 'kya', 'hai'], ['me', 'kya', 'kya', 'hai'],
  ['mein', 'kya', 'hai'], ['me', 'kya', 'hai'],
  ['mein', 'kya', 'milega'], ['me', 'kya', 'milega'],
  ['mein', 'kya', 'kha', 'sakta', 'hun'], ['me', 'kya', 'kha', 'sakta', 'hun'],
  ['mein', 'kya', 'kha', 'sakte', 'hain'], ['mein', 'kya', 'options', 'hai'],
];

function endsWithSeq(toks, seq) {
  if (toks.length < seq.length) return false;
  for (let i = 0; i < seq.length; i++) {
    if (toks[toks.length - seq.length + i] !== seq[i]) return false;
  }
  return true;
}

// Index of the first occurrence of `seq` as a contiguous run in `toks`, else -1.
function indexOfSeq(toks, seq) {
  for (let i = 0; i + seq.length <= toks.length; i++) {
    let ok = true;
    for (let j = 0; j < seq.length; j++) { if (toks[i + j] !== seq[j]) { ok = false; break; } }
    if (ok) return i;
  }
  return -1;
}

// Spoken payment method → canonical token. Hinglish + wallet brand names.
const METHOD_WORDS = {
  cash: 'cash', nakad: 'cash', nagad: 'cash', nakat: 'cash',
  upi: 'upi', gpay: 'upi', googlepay: 'upi', phonepe: 'upi', paytm: 'upi', bhim: 'upi', scan: 'upi', qr: 'upi',
  card: 'card', kaard: 'card', swipe: 'card', debit: 'card', credit: 'card',
};
function parseSpokenMethod(toks) {
  for (const t of toks) { if (METHOD_WORDS[t]) return METHOD_WORDS[t]; }
  return null;
}
// A settle keyword marks that a method-bearing utterance is a settle (not e.g. "cash counter").
const SETTLE_KEYWORDS = new Set(['settle', 'bill', 'print', 'payment', 'paid', 'pay']);

// Pull a table number out of "table 4" / "table no 4" / "spot chaar" — used to settle a
// specific table from the spot map ("settle table 4", "table 4 ka bill").
const SPOT_NO_FILLERS_M = new Set(['no', 'number', 'num', 'nambar', 'nambr']);
function findTableNumber(toks) {
  for (let i = 0; i < toks.length - 1; i++) {
    if (toks[i] !== 'table' && toks[i] !== 'spot') continue;
    let j = i + 1;
    if (SPOT_NO_FILLERS_M.has(toks[j]) && j + 1 < toks.length) j += 1;
    const n = asQty(toks[j]);
    if (n != null) return n;
  }
  return null;
}

// Whole-order cancel cue words — with an order/cart noun (or "cart clear/khaali") they
// mean "wipe the cart", not "remove one line".
const FULL_ORDER_WORDS = new Set(['poora', 'pura', 'puura', 'pooora', 'saara', 'sara', 'saari', 'sab', 'sabkuch', 'complete', 'entire', 'whole']);
const CANCEL_VERBS = new Set(['cancel', 'hata', 'hatao', 'nikaal', 'nikal', 'clear', 'khaali', 'delete', 'remove']);
// Words around a cancel that add nothing: "table 4 ka ye order cancel kar do".
const AROUND_CANCEL = new Set(['pe', 'par', 'per', 'ka', 'ki', 'ke', 'mein', 'me', 'ye', 'yeh', 'is', 'iss', 'wala', 'mera', 'hamara', 'karo', 'kar', 'do', 'de', 'dena']);

/**
 * Is "order", or a table, the only thing being cancelled? "order cancel karo" is the
 * natural way to say it, but parsed as a dish called "order" and did nothing, and
 * "table 4 cancel karo" opened the table instead. Naming a dish leaves it a remove.
 */
function namesOnlyTheOrder(toks) {
  const tableAt = toks.findIndex((t) => t === 'table' || t === 'spot');
  const hasTable = findTableNumber(toks) != null;
  const rest = toks.filter((t, i) => {
    if (CANCEL_VERBS.has(t) || AROUND_CANCEL.has(t)) return false;
    if (!hasTable || tableAt < 0) return true;
    // The table's own words: "table", any "no/number", and the number itself.
    return !(i >= tableAt && i <= tableAt + 2 && (i === tableAt || SPOT_NO_FILLERS_M.has(t) || asQty(t) != null));
  });
  if (rest.length === 0) return hasTable;
  return rest.length === 1 && (rest[0] === 'order' || rest[0] === 'orders');
}

// Bare "remove the last thing" phrasings (no item named) → remove the last-added line.
const BARE_REMOVE = new Set([
  'cancel', 'cancel karo', 'cancel kar do', 'hata do', 'hatao', 'hata de',
  'nikaal do', 'nikaalo', 'nikal do', 'nikalo', 'remove', 'remove karo', 'delete karo',
]);
const LAST_REF = /\b(ye|yeh|is|isko|last|aakhri|aakhiri|akhri|pichla|pichhla|abhi)\b/;

// Offer-apply verbs stripped from the tail to leave the offer NAME phrase. "laga do" /
// "lagao" alone are PUNCH (see grammar) — apply_offer only fires with an offer/discount
// keyword OR an unambiguous "apply" verb, so a plain punch is never hijacked.
const OFFER_APPLY_TAILS = [
  ['apply', 'kar', 'do'], ['apply', 'karo'], ['apply'],
  ['laga', 'do'], ['laga', 'dena'], ['lagao'], ['lagana'], ['lga', 'do'],
];
const OFFER_NOUNS = new Set(['offer', 'offers', 'discount', 'deal', 'scheme']);
const OFFER_STOPWORDS = new Set(['offer', 'offers', 'discount', 'deal', 'scheme', 'wala', 'wale', 'wali', 'ka', 'ke', 'ki', 'ye', 'yeh', 'is']);

// Kitchen-note cue words. A "<item> mein <…cue…>" utterance is an instruction, not an add.
const NOTE_CUES = new Set(['mat', 'bina', 'kam', 'zyada', 'zada', 'extra', 'no', 'without', 'halka', 'tez', 'less', 'more', 'naram', 'sukha', 'sookha', 'spicy', 'teekha', 'tikha']);
const NOTE_LEAD = new Set(['note', 'instruction', 'likho', 'likh']);
const NOTE_SEPS = [['ke', 'saath'], ['mein'], ['me'], ['pe'], ['par']];

// Set an absolute quantity on a cart line. EXPLICIT markers only ("quantity", or a number
// with "rakho") so the tested trailing-qty add ("samosa chaar kar do" = add 4) and
// hold_order ("hold pe rakho", no number) are untouched. Returns { qty, itemPhrase } or null.
const RAKHO_TAILS = [['hi', 'rakho'], ['hi', 'rakhna'], ['rakho'], ['rakhna'], ['rakh', 'do']];
function parseSetQuantity(toks) {
  const qi = toks.indexOf('quantity');
  if (qi >= 0) {
    let qty = null;
    for (let k = qi + 1; k < toks.length; k++) { const q = asQty(toks[k]); if (q != null) { qty = q; break; } }
    if (qty == null) return null;
    let head = toks.slice(0, qi);
    while (head.length && ['ki', 'ka', 'ke'].includes(head[head.length - 1])) head = head.slice(0, -1);
    return { qty, itemPhrase: head.join(' ') };
  }
  for (const tail of RAKHO_TAILS) {
    if (endsWithSeq(toks, tail)) {
      const head = toks.slice(0, toks.length - tail.length);
      if (!head.length) return null;
      const qty = asQty(head[head.length - 1]);
      if (qty == null) return null; // "hold pe rakho" — no number → not a set
      return { qty, itemPhrase: head.slice(0, -1).join(' ') };
    }
  }
  return null;
}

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

function asQty(tok) {
  if (tok == null) return null;
  if (NUMBER_WORDS[tok] != null) return NUMBER_WORDS[tok];
  if (/^\d+$/.test(tok)) return parseInt(tok, 10);
  return null;
}

/**
 * Parse an add-item utterance into { qty, itemPhrase }, or null if nothing to add.
 * Quantity may come FIRST ("do cappuccino" = 2 cappuccino) or LAST ("roti paanch" =
 * 5 roti) — trailing is the natural phrasing when adjusting a count. Trailing
 * imperative verbs ("roti paanch karo") are stripped first. Bare trailing 'do' is
 * treated as the verb "give", never as the number 2 (menuIndex strips it as filler).
 */
/**
 * Split a compound order into per-item segments: "2 cappuccino 1 americano 1 eggs
 * benedict" — a new quantity token starts a new segment; 'aur'/'and'/'plus' separate.
 * Returns [{ qty, itemPhrase }, ...] when there are >= 2 segments, else null (the
 * single-item path handles trailing-qty and other shapes better).
 */
function stripTrailingVerbs(tokens) {
  let toks = tokens.slice();
  let stripped = true;
  while (stripped && toks.length) {
    stripped = false;
    for (const bg of TRAILING_VERB_BIGRAMS) {
      if (endsWithSeq(toks, bg)) { toks = toks.slice(0, -bg.length); stripped = true; break; }
    }
    if (!stripped && TRAILING_VERBS.has(toks[toks.length - 1])) { toks.pop(); stripped = true; }
  }
  return toks;
}

export function parseMultiAdd(tokens) {
  if (!tokens || tokens.length < 3) return null;
  let toks = stripTrailingVerbs(tokens);
  const SEPARATORS = new Set(['aur', 'and', 'plus']);
  // Connectives carry no item identity and must not form their own segment
  // ("SAATH MEIN ek samosa" is one item, not two).
  const CONNECTIVES = new Set(['saath', 'sath', 'mein', 'me', 'bhi', 'please', 'pls']);
  toks = toks.filter((t) => !CONNECTIVES.has(t));
  // A compound order needs >= 2 explicit quantity markers ("2 X 1 Y") — a single
  // mid-phrase 'ek' is just part of one item's phrasing.
  if (toks.filter((t) => asQty(t) != null).length < 2) return null;
  const segments = [];
  let cur = null;
  for (const t of toks) {
    if (SEPARATORS.has(t)) { if (cur?.words.length) { segments.push(cur); cur = null; } continue; }
    const q = asQty(t);
    if (q != null && (!cur || cur.words.length > 0)) {
      if (cur?.words.length) segments.push(cur);
      cur = { qty: q, words: [] };
      continue;
    }
    if (!cur) cur = { qty: 1, words: [] };
    cur.words.push(t);
  }
  if (cur?.words.length) segments.push(cur);
  if (segments.length < 2) return null;
  // Each segment carries its own trailing verbs ("cappuccino ADD KARO, ek americano…").
  return segments
    .map((seg) => ({ qty: seg.qty, itemPhrase: stripTrailingVerbs(seg.words).join(' ') }))
    .filter((seg) => seg.itemPhrase);
}


export function parseAddItem(tokens) {
  if (!tokens || tokens.length === 0) return null;

  let toks = stripTrailingVerbs(tokens);
  if (toks.length === 0) return null;

  // Remove a trailing punch command only when an item precedes it.
  // Standalone punch commands remain handled by matchCommand.
  const punchSuffixes = [
    ['punch', 'kar', 'do'],
    ['punch', 'karo'],
    ['punch'],
  ];

  for (const suffix of punchSuffixes) {
    if (
      toks.length > suffix.length &&
      toks.slice(-suffix.length).join(' ') === suffix.join(' ')
    ) {
      toks = toks.slice(0, -suffix.length);
      break;
    }
  }

  let qty = 1;
  const leadQty = asQty(toks[0]);

  if (leadQty != null && toks.length > 1) {
    // A leading number is a quantity only if an item follows it.
    qty = leadQty;
    toks = toks.slice(1);
  } else {
    const lastTok = toks[toks.length - 1];
    const tailQty = lastTok === 'do' ? null : asQty(lastTok);

    if (tailQty != null && toks.length > 1) {
      qty = tailQty;
      toks = toks.slice(0, -1);
    }
  }

  const itemPhrase = toks.join(' ').trim();
  if (!itemPhrase) return null;

  return { qty, itemPhrase };
}


export function matchCommand(transcript, { surface = 'kitchen' } = {}) {
  const text = normalize(transcript);
  if (!text) return { intent: null };
  const toks = text.split(' ');
  // Leading "haan/chhotu/jaldi…" fillers carry no meaning on the floor — strip them
  // up front so homophones/questions/fallbacks all see the real utterance.
  let ftoks = toks;
  if (surface === 'floor') {
    ftoks = toks.slice();
    while (ftoks.length > 1 && LEADING_FILLERS.has(ftoks[0])) ftoks = ftoks.slice(1);
  }
  const ftext = ftoks.join(' ');
  // Whole-utterance "punch" homophone — only when it's the entire phrase (see set def).
  if (surface === 'floor' && PUNCH_HOMOPHONES.has(ftext)) return { intent: 'punch', matched: ftext };
  // "<X> mein kya kya hai?" — a category question. Checked BEFORE the fixed commands,
  // because bare "kya kya hai" (no prefix) must still match query_order below.
  if (surface === 'floor') {
    for (const tail of VARIANT_QUESTION_TAILS) {
      if (endsWithSeq(ftoks, tail) && ftoks.length > tail.length) {
        return { intent: 'query_variants', itemPhrase: ftoks.slice(0, ftoks.length - tail.length).join(' ') };
      }
    }
    for (const tail of CATEGORY_QUESTION_TAILS) {
      if (endsWithSeq(ftoks, tail) && ftoks.length > tail.length) {
        const phrase = ftoks.slice(0, ftoks.length - tail.length).join(' ');
        return { intent: 'query_category', itemPhrase: phrase };
      }
    }
    // Settle WITH an explicit payment method ("cash se settle karo") and/or a table
    // reference ("settle table 4", "table 4 ka bill"). Bare settle/print (neither) is left
    // to the fixed-command grammar below so "table 4 kholo" still opens the table.
    if (ftoks.some((t) => SETTLE_KEYWORDS.has(t))) {
      const spokenMethod = parseSpokenMethod(ftoks);
      const settleTable = findTableNumber(ftoks);
      if (spokenMethod || settleTable != null) {
        return { intent: 'settle', ...(spokenMethod ? { method: spokenMethod } : {}), ...(settleTable != null ? { table: settleTable } : {}) };
      }
    }
    // Full-order cancel: a whole-order cue + a cancel verb, or an explicit "cart clear".
    const hasCancelVerb = ftoks.some((t) => CANCEL_VERBS.has(t)) || endsWithSeq(ftoks, ['hata', 'do']);
    const hasFullCue = ftoks.some((t) => FULL_ORDER_WORDS.has(t));
    const cartClear = indexOfSeq(ftoks, ['cart', 'clear']) >= 0 || indexOfSeq(ftoks, ['cart', 'khaali']) >= 0;
    if ((hasFullCue && hasCancelVerb) || cartClear || (hasCancelVerb && namesOnlyTheOrder(ftoks))) {
      const cancelTable = findTableNumber(ftoks);
      return { intent: 'cancel_order', ...(cancelTable != null ? { table: cancelTable } : {}) };
    }
    // Apply an offer by name. Requires an offer/discount noun, or an unambiguous "apply"
    // tail — otherwise "laga do" is a punch, not an offer.
    const endsApply = endsWithSeq(ftoks, ['apply', 'kar', 'do']) || endsWithSeq(ftoks, ['apply', 'karo']) || ftoks[ftoks.length - 1] === 'apply';
    const hasOfferNoun = ftoks.some((t) => OFFER_NOUNS.has(t));
    if (hasOfferNoun || endsApply) {
      let toks2 = ftoks.slice();
      for (const v of OFFER_APPLY_TAILS) { if (endsWithSeq(toks2, v)) { toks2 = toks2.slice(0, -v.length); break; } }
      const phrase = toks2.filter((t) => !OFFER_STOPWORDS.has(t)).join(' ').trim();
      return { intent: 'apply_offer', itemPhrase: phrase };
    }
    // Kitchen note. Bare "note <text>", or "<item> mein <instruction>" where the tail
    // carries a cue word (so a normal add like "chai mein adrak" is untouched).
    if (NOTE_LEAD.has(ftoks[0]) && ftoks.length > 1) {
      return { intent: 'add_note', itemPhrase: '', note: ftoks.slice(1).join(' ') };
    }
    for (const sep of NOTE_SEPS) {
      const idx = indexOfSeq(ftoks, sep);
      if (idx > 0 && idx + sep.length < ftoks.length) {
        const after = ftoks.slice(idx + sep.length);
        if (after.some((t) => NOTE_CUES.has(t))) {
          return { intent: 'add_note', itemPhrase: ftoks.slice(0, idx).join(' '), note: after.join(' ') };
        }
      }
    }
    // Set an absolute quantity ("<item> ki quantity N", "ek hi rakho"). Explicit markers
    // only — bare "<item> N kar do" stays an add, "hold pe rakho" stays hold_order.
    const setQ = parseSetQuantity(ftoks);
    if (setQ) return { intent: 'set_quantity', qty: setQ.qty, itemPhrase: setQ.itemPhrase };
  }
  const negated = toks.some((t) => NEGATIONS.has(t));

  // A "done" match under negation must never auto-complete ("not ready", "ready nahi").
  const settle = (intent, matched) =>
    (intent === 'done' && negated) ? { intent: null, suppressed: 'negation' } : { intent, matched };

  // Pass 1 — literal. Punch commit phrases must match the whole utterance;
  // other commands retain their existing subsequence matching behaviour.
  for (const g of FOLDED_GRAMMAR) {
    if (g.surface !== surface) continue;
    for (let i = 0; i < g.literal.length; i++) {
      const wholePunch =
        surface === 'floor' &&
        g.intent === 'punch' &&
        g.literal[i].join(' ') === ftext;

      if (wholePunch || (g.intent !== 'punch' && phraseInTokens(g.literal[i], toks))) {
        return settle(g.intent, g.literal[i].join(' '));
      }
    }
  }

  const foldedToks = foldTokens(toks);
  const foldedFtext = foldTokens(ftoks).join(' ');

  for (const g of FOLDED_GRAMMAR) {
    if (g.surface !== surface) continue;
    for (let i = 0; i < g.phonetic.length; i++) {
      const wholePunch =
        surface === 'floor' &&
        g.intent === 'punch' &&
        g.phonetic[i].join(' ') === foldedFtext;

      if (g.phonetic[i].length &&
          (wholePunch || (g.intent !== 'punch' && phraseInTokens(g.phonetic[i], foldedToks)))) {
        return settle(g.intent, g.source[i]);
      }
    }
  }

  // Floor-only parametric fallbacks.
  if (surface === 'floor') {
    // "table 4 (ka order lo / kholo)" / "table NUMBER chaar" / "spot chaar" — open that
    // spot's order screen. STT loves "Table Number Chaar" — skip the no/number filler.
    // "table 4 PE do cappuccino add kar do" is a COMPOUND: open the table AND run the
    // rest — captured as thenText for the controller to resolve as a follow-up command.
    const SPOT_NO_FILLERS = new Set(['no', 'number', 'num', 'nambar', 'nambr']);
    for (let i = 0; i < ftoks.length - 1; i++) {
      if (ftoks[i] !== 'table' && ftoks[i] !== 'spot') continue;
      let j = i + 1;
      if (SPOT_NO_FILLERS.has(ftoks[j]) && j + 1 < ftoks.length) j += 1;
      const table = asQty(ftoks[j]);
      if (table == null) continue;
      const after = ftoks.slice(j + 1);
      if (['pe', 'par', 'per', 'mein', 'me'].includes(after[0]) && after.length >= 2) {
        const thenText = after.slice(1).join(' ');
        // "pe order lo" / "pe kholo" is just the open-verb, not a follow-up command
        if (!/^(order|khol|open)/.test(thenText)) return { intent: 'open_table', table, thenText };
      }
      return { intent: 'open_table', table };
    }
    if (ftoks[0] === 'counter' && ftoks.length <= 3) return { intent: 'open_counter' };
    // "customer ka naam Rahul number 98765…" / "naam Rahul" / "number 9876543210"
    if (['customer', 'naam', 'name', 'number', 'phone', 'mobile'].includes(ftoks[0])) {
      const nameIdx = ftoks.findIndex((t) => t === 'naam' || t === 'name');
      const numIdx = ftoks.findIndex((t) => t === 'number' || t === 'phone' || t === 'mobile');
      let name = '';
      if (nameIdx >= 0) {
        const end = numIdx > nameIdx ? numIdx : ftoks.length;
        name = ftoks.slice(nameIdx + 1, end).filter((t) => t !== 'ka' && t !== 'hai').slice(0, 4).join(' ');
      } else if (ftoks[0] === 'customer' && numIdx < 0) {
        name = ftoks.slice(1).filter((t) => t !== 'ka' && t !== 'hai').slice(0, 4).join(' ');
      }
      let phone = '';
      if (numIdx >= 0) {
        phone = ftoks.slice(numIdx + 1).join('').replace(/\D/g, '');
        if (phone.length < 7) phone = '';
      }
      if (name || phone) return { intent: 'set_customer', name: name || undefined, phone: phone || undefined };
    }
    // Bare / "this item" cancel with no item named → remove the last-added line. Checked
    // before the item-named remove-trailer so "ye cancel karo" / "last item hata do" don't
    // parse "ye" / "last item" as a (missing) dish.
    if (BARE_REMOVE.has(ftext) || (LAST_REF.test(ftext) && ftoks.some((t) => CANCEL_VERBS.has(t)) && ftoks.length <= 5)) {
      return { intent: 'remove_item', target: 'last' };
    }
    // "<item> nikaal do / hata do / cancel" → remove, NOT add.
    for (const trailer of REMOVE_TRAILERS) {
      if (endsWithSeq(ftoks, trailer) && ftoks.length > trailer.length) {
        const parsed = parseAddItem(ftoks.slice(0, ftoks.length - trailer.length));
        if (parsed) return { intent: 'remove_item', qty: parsed.qty, itemPhrase: parsed.itemPhrase };
      }
    }
    // Compound order: "2 cappuccino 1 americano …" → one add per segment.
    const multi = parseMultiAdd(ftoks);
    if (multi) return { intent: 'add_multi', items: multi };
    // Anything else is a single item to add.
    const parsed = parseAddItem(ftoks);
    if (parsed) return { intent: 'add_item', qty: parsed.qty, itemPhrase: parsed.itemPhrase };
  }
  return { intent: null };
}

// ── Availability ────────────────────────────────────────────────────────────
// Deliberately narrow. In a hot kitchen nobody walks to a screen to tick a box,
// so breaks are DECLARED by voice — but a regex that reaches too far would
// swallow ordinary talk and take a chef off the board mid-service.
const BREAK_RE = /\b(break|chai|khana|lunch)\b.*\b(ja|le|pe|peene)\b|\bbreak\b/i;
const BACK_RE = /\b(wapas|wapis)\s*(aa\s*)?(gaya|gayi|aagaya)\b|\bfree\s+hoon\b/i;

/**
 * "break pe ja raha hoon" / "wapas aa gaya" → a status change, else null.
 *
 * Coming back is checked first so "break se wapas aa gaya" reads as free rather
 * than matching the word break and putting them straight back on a break.
 */
export function parseAvailability(transcript) {
  const t = String(transcript || '').toLowerCase();
  if (BACK_RE.test(t)) return { status: 'free' };
  if (BREAK_RE.test(t)) return { status: 'break' };
  return null;
}

/**
 * The derived half of availability. A chef with questions in flight is busy
 * whether or not anyone said so — but a DECLARED break, or a phone that has
 * gone away, always wins. Routing a ticket to someone who has stepped out is
 * the failure that makes a kitchen stop trusting the whole thing.
 */
export function effectiveStatus(declared, openQuestionCount = 0) {
  if (declared === 'break' || declared === 'away') return declared;
  return openQuestionCount > 0 ? 'busy' : 'free';
}
