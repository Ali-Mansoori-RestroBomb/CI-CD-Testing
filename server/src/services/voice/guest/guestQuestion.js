/**
 * F6 (#176): did the guest ask the captain something Chotu can help with?
 *
 * Pure keyword rules over the (translit) transcript — no AI provider ever sees
 * guest speech. No kind means table talk, and table talk gets silence.
 */

const RULES = [
  ['spicy', /\b(spicy|teekh[aei]?|tikh[aei]?|mirchi|hot)\b/],
  ['starter', /\b(starters?|snacks?|appeti[sz]ers?)\b/],
  ['special', /\b(special|accha|acha|achha|achcha|best|famous|recommend\w*)\b/],
  ['jain', /\bjain\b/],
  ['veg', /\b(veg|vegetarian|shakahari)\b/],
  ['dessert', /\b(sweets?|meetha|mitha|desserts?)\b/],
];

const norm = (t) => String(t ?? '')
  .toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export function parseGuestQuestion(transcript) {
  // "non veg" asks for the opposite of veg: drop it before the veg rule can see it.
  const t = norm(transcript).replace(/\bnon\s?veg\w*/g, ' ');
  if (!t) return [];
  // Chotu's own whisper ("… suggest karo") picked up by the mic is not a guest question.
  if (t.includes('suggest karo')) return [];
  return RULES.filter(([, rx]) => rx.test(t)).map(([kind]) => kind);
}
