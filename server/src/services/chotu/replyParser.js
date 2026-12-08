/**
 * B5.2 (#211) — what an inbound WhatsApp reply to Chotu means.
 *
 * Pure. v1 is read-only by decision, so this is the ONLY inbound that may
 * change anything, and all it may change is a score or a preference:
 *
 *   score  1-5 / ek..paanch / one..five / एक..पाँच   -> ChotuDay.replies
 *   stop   stop, band karo, mat bhejo                -> prefs.whatsapp = false
 *   less   kam, kam karo, less                       -> prefs.volume = 'less'
 *   help   everything else                           -> one help line, no write
 *
 * The bias is deliberate and runs one way: a reply that is not unmistakably one
 * of those gets the help line. Owners type sentences, and a sentence that
 * happens to carry a digit ("aaj 4 orders cancel hue") must never become
 * tonight's score — a wrong score is silent, lives in the mood calendar, and
 * feeds dayScore's history. Asking again costs one line.
 *
 * Precedence: stop > less > score. A message that says both ("4 lekin band
 * karo") is honoured as the quieter of the two, because the cost of getting
 * that wrong is a message somebody asked not to receive.
 */

/** Non-ASCII digit shapes a phone keyboard can produce. */
const DIGIT_MAP = (() => {
  const m = new Map();
  const bases = [0x0660 /* Arabic-Indic */, 0x06f0 /* Extended Arabic-Indic */, 0x0966 /* Devanagari */];
  for (const base of bases) for (let d = 0; d <= 9; d += 1) m.set(String.fromCodePoint(base + d), String(d));
  return m;
})();

const SCORES = new Map(Object.entries({
  1: 1, ek: 1, one: 1, एक: 1,
  2: 2, do: 2, two: 2, दो: 2,
  3: 3, teen: 3, tin: 3, three: 3, तीन: 3,
  4: 4, char: 4, chaar: 4, four: 4, चार: 4,
  5: 5, paanch: 5, panch: 5, paach: 5, five: 5, पांच: 5, 'पाँच': 5,
}));

/** Single words that mean "stop sending me this". */
const STOP_WORDS = new Set(['stop', 'band', 'bandh', 'bnd', 'unsubscribe', 'बंद', 'रोको', 'बन्द']);
/** Multi-word ways of saying it that no single word above catches. */
const STOP_PHRASES = [/\bmat\s+(bhejo|bhejna|karo|kar)\b/u, /\bbas\s+karo\b/u, /\bno\s+more\b/u, /\bनहीं\s+चाहिए\b/u];

/** Single words that mean "fewer of these". */
const LESS_WORDS = new Set(['kam', 'kum', 'less', 'fewer', 'reduce', 'कम']);
const LESS_PHRASES = [/\bzyada\s+mat\b/u, /\bthode?\s+hi\b/u];

/**
 * Words allowed to sit beside a score without turning the reply into a
 * sentence. Anything outside this list means the person wrote prose.
 */
const FILLER = new Set([
  'hai', 'he', 'tha', 'thi', 'the', 'raha', 'rahi', 'rha', 'hi', 'to', 'toh',
  'din', 'shift', 'aaj', 'today', 'ok', 'okay', 'theek', 'thik', 'sahi',
  'star', 'stars', 'rating', 'number', 'out', 'of', 'se', 'bhai', 'sir', 'ji',
  'boss', 'haan', 'han', 'yes', 'only', 'sirf', 'दिन', 'आज', 'ही', 'है', 'था',
]);

/**
 * A score reply is a number with at most a little company; a stop or a less is
 * a short instruction. Past these lengths the person is writing prose, and
 * prose gets the help line however many keywords it happens to contain —
 * "4 table kam the" is a sentence about tables, not a request for less.
 */
const MAX_TOKENS_SCORE = 4;
const MAX_TOKENS_PREF = 6;

const HELP = Object.freeze({ intent: 'help', value: null });

/** Lowercase, ASCII-ise the digits, drop punctuation, collapse the spaces. */
function normalize(raw) {
  let s = raw.normalize('NFKC').toLowerCase();
  s = s.replace(/[٠-٩۰-۹०-९]/gu, (d) => DIGIT_MAP.get(d) ?? d);
  // "4/5", "4 out of 5", "3 se 5" — the scale the person is answering on, not a second score.
  s = s.replace(
    /\s*(?:\/|\bout\s+of\b|\bse\b|\bmein?\s+se\b|में\s*से|से)\s*(?:5|paanch|panch|five|पांच|पाँच)\s*[^\p{L}\p{N}]*$/u,
    '',
  );
  return s.replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

/**
 * @param {unknown} raw the message text exactly as it arrived
 * @returns {{ intent: 'score'|'stop'|'less'|'help', value: number|null }}
 */
export function parseReply(raw) {
  if (typeof raw !== 'string') return HELP;
  const text = normalize(raw);
  if (!text) return HELP;
  const tokens = text.split(' ');
  if (tokens.length > MAX_TOKENS_PREF) return HELP;

  if (tokens.some((t) => STOP_WORDS.has(t)) || STOP_PHRASES.some((re) => re.test(text))) {
    return { intent: 'stop', value: null };
  }
  if (tokens.some((t) => LESS_WORDS.has(t)) || LESS_PHRASES.some((re) => re.test(text))) {
    return { intent: 'less', value: null };
  }

  if (tokens.length > MAX_TOKENS_SCORE) return HELP;
  const found = tokens.filter((t) => SCORES.has(t));
  // Exactly one score, and nothing around it but filler. "2 ya 3" is a question,
  // not an answer; "aaj 4 orders cancel hue" is a sentence.
  if (found.length !== 1) return HELP;
  if (!tokens.every((t) => SCORES.has(t) || FILLER.has(t))) return HELP;
  return { intent: 'score', value: SCORES.get(found[0]) };
}
