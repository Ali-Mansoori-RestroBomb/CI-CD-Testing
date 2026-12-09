/**
 * Restaurant-floor cleanup of an STT transcript, before anything routes it (#267, improve 2).
 *
 * Sarvam saaras:v3 takes no vocabulary or prompt, so the model cannot be told that
 * "table" and "punch" are the words that matter here. What it gets wrong on them is
 * consistent, though — accent and kitchen noise turn "table" into "tablet"/"tebal",
 * an English-speaking captain's "table four" is spelled out, and a translit pass
 * sometimes leaves a Devanagari word behind. Those are fixed here, deterministically,
 * so every later stage (grammar, menu resolver, scope gate) sees one spelling.
 *
 * Deliberately narrow: only words with one plausible meaning on a restaurant floor
 * are rewritten. Dish-name mishearings are the menu resolver's job (phonetic fold +
 * fuzzy + learned aliases), not this file's.
 */

// "table" as heard through accents and noise.
const TABLE_VARIANTS = /\b(tablet|tabel|tebal|tebel|tebul|tabal|taibal|teble|tabul|tebil|tabil|tavel|tewal)\b/g;

// Spelled-out English numbers, but ONLY straight after table/token/number. "to" and "too"
// are out on purpose: "table to kholo" is Hindi, and reading it as table 2 opens the wrong
// table. "for" counts unless a number follows it: "table for two" is a party, not table 4.
// "do" (=2 in Hindi) and "for" elsewhere are left alone.
const AFTER_SLOT = '(table|token|number|no)';
const EN_NUMBERS = {
  one: 1, won: 1, two: 2, three: 3, tree: 3, four: 4, for: 4, fore: 4,
  five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const SPOKEN_COUNT = `\\d|${Object.keys(EN_NUMBERS).filter((w) => w !== 'for' && w !== 'fore').join('|')}`;
const SLOT_NUMBER = new RegExp(
  `\\b${AFTER_SLOT}\\s+(${Object.keys(EN_NUMBERS).join('|')})\\b(?!\\s+(?:${SPOKEN_COUNT}))`,
  'g',
);

// Devanagari words a translit pass occasionally leaves untouched on short clips.
const DEVANAGARI = {
  'टेबल': 'table', 'हो': 'ho', 'गया': 'gaya', 'गयी': 'gayi', 'हाँ': 'haan', 'हां': 'haan', 'नहीं': 'nahi',
  'पंच': 'punch', 'बिल': 'bill', 'ऑर्डर': 'order', 'आर्डर': 'order', 'टोटल': 'total', 'कितना': 'kitna',
  'एक': 'ek', 'दो': 'do', 'तीन': 'teen', 'चार': 'chaar', 'पांच': 'paanch', 'पाँच': 'paanch',
  'छोटू': 'chotu', 'सुनो': 'suno', 'कर': 'kar', 'करो': 'karo', 'दे': 'de', 'है': 'hai', 'का': 'ka', 'की': 'ki', 'के': 'ke',
  'में': 'mein', 'पे': 'pe', 'और': 'aur', 'चाय': 'chai', 'कॉफी': 'coffee', 'रेडी': 'ready',
};
const DEVANAGARI_WORD = /[ऀ-ॿ]+/g;

// Mishearings of floor verbs that only make sense one way.
const PHRASES = [
  [/\b(k o t|k\.o\.t|kay o tee)\b/g, 'kot'],
  [/\bsettel\b/g, 'settle'],
  [/\b(parsal|parsel|parshal)\b/g, 'parcel'],
  [/\b(take away|tek away|takeway)\b/g, 'takeaway'],
  [/\b(dine inn|dyne in|dain in)\b/g, 'dine in'],
];

/**
 * @param {string} transcript raw STT text
 * @returns {string} the same utterance, with restaurant vocabulary put back in one spelling
 */
export function normalizeRestaurantSpeech(transcript) {
  let s = String(transcript || '');
  if (!s.trim()) return '';
  s = s.replace(DEVANAGARI_WORD, (w) => DEVANAGARI[w] ?? w);
  // Every later stage lower-cases anyway; callers keep the raw text for display.
  s = s.toLowerCase();
  s = s.replace(TABLE_VARIANTS, 'table');
  s = s.replace(SLOT_NUMBER, (_m, slot, n) => `${slot} ${EN_NUMBERS[n]}`);
  for (const [rx, to] of PHRASES) s = s.replace(rx, to);
  return s.replace(/\s+/g, ' ').trim();
}
