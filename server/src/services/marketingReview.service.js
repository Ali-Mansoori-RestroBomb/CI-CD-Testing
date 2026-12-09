import { AI_MODELS } from './claudeClient.js';
import realClient from './marketingLlm.js';

/**
 * Marketing Kit AI review generation — variance engine + similarity gate.
 * Anti-spam rules (docs/superpowers/specs/2026-07-15-marketing-kit-design.md):
 * randomized tone/length/language/emoji seeds, recent-opening negative examples,
 * trigram similarity gate vs the restaurant's recent generations, no SEO phrasing.
 */

const TONES = [
  'chill and casual',
  'genuinely enthusiastic',
  'matter-of-fact',
  'warm and friendly',
  'slightly foodie-nerdy',
];

/** Bias short — most real Google reviews are 1-2 lines. */
const LENGTHS = [
  { label: 'very short', hint: 'one short sentence, under 15 words', weight: 0.4 },
  { label: 'short', hint: '1-2 sentences, 15-30 words', weight: 0.4 },
  { label: 'medium', hint: '2-3 sentences, 30-60 words', weight: 0.2 },
];

const LANGUAGES = {
  hinglish: {
    label: 'hinglish',
    hint: 'Casual Hinglish — Hindi words in Latin script mixed naturally with English (e.g. "ekdum mast", "bahut tasty")',
  },
  english: {
    label: 'english',
    hint: 'Simple, natural Indian English',
  },
};

const SIMILARITY_THRESHOLD = 0.55;

function normalizeForTrigrams(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function trigramSimilarity(a, b) {
  const grams = (s) => {
    const t = normalizeForTrigrams(s);
    const set = new Set();
    for (let i = 0; i <= t.length - 3; i++) set.add(t.slice(i, i + 3));
    return set;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return inter / (ga.size + gb.size - inter);
}

function weightedPick(items, rng) {
  const total = items.reduce((s, it) => s + (it.weight ?? 1), 0);
  let roll = rng() * total;
  for (const it of items) {
    roll -= it.weight ?? 1;
    if (roll <= 0) return it;
  }
  return items[items.length - 1];
}

export function pickSeed(rng, language) {
  return {
    tone: TONES[Math.floor(rng() * TONES.length)],
    length: weightedPick(LENGTHS, rng),
    language: LANGUAGES[language] || LANGUAGES.english,
    emoji: rng() < 0.3,
  };
}

const ASPECT_TEXT = {
  ambience: 'the ambience/vibe of the place',
  food: 'the food',
  service: 'the service/staff',
};

export function buildReviewPrompt({ restaurantName, area, aspects, dishNames, freeText, seed, recentOpenings, styleAnchors }) {
  const aspectsText = (aspects || []).map((a) => ASPECT_TEXT[a] || a).join(' and ');
  const lines = [
    'You write short Google reviews in the voice of a real Indian restaurant customer who just visited.',
    '',
    `Restaurant: ${restaurantName}${area ? ` (${area})` : ''}`,
    `The customer loved: ${aspectsText || 'the overall experience'}`,
  ];
  if (styleAnchors?.length) {
    lines.push(
      '',
      'Real reviews people wrote for this place — match their natural style variety, do NOT copy their phrases:',
      ...styleAnchors.slice(0, 6).map((t) => `- "${String(t).slice(0, 200)}"`)
    );
  }
  if (dishNames?.length) lines.push(`Dishes they picked out: ${dishNames.join(', ')}`);
  if (freeText) lines.push(`In their own words: "${freeText}"`);
  lines.push(
    '',
    'Write ONE review only. Style seed (follow strictly):',
    `- Tone: ${seed.tone}`,
    `- Length: ${seed.length.hint}`,
    `- Language: ${seed.language.hint}`,
    seed.emoji ? '- You may use at most 1-2 emoji.' : '- Do not use any emoji.',
    '',
    'Hard rules:',
    '- Sound like a real person, not an advertisement. No marketing superlatives like "best in town" or "a must visit for everyone".',
    '- Mention dishes naturally if provided. NEVER write SEO phrases like "best <dish> in <locality>".',
    '- Never mention discounts, offers, rewards, or being asked to write a review.',
  );
  if (recentOpenings?.length) {
    lines.push(`- Do NOT start the review with any of these openings: ${recentOpenings.map((o) => `"${o}"`).join(', ')}`);
  }
  lines.push('- Output only the review text, nothing else.');
  return lines.join('\n');
}

function maxSimilarity(text, recentTexts) {
  let max = 0;
  for (const r of recentTexts || []) {
    const s = trigramSimilarity(text, r);
    if (s > max) max = s;
  }
  return max;
}

function openingOf(text, words = 5) {
  return String(text || '').split(/\s+/).slice(0, words).join(' ');
}

async function generateOne({ restaurantName, area, aspects, dishNames, freeText, recentTexts, styleAnchors, language }, { claude, rng }) {
  const recentOpenings = (recentTexts || []).slice(0, 30).map((t) => openingOf(t)).filter(Boolean).slice(0, 12);
  let attempt = 0;
  let text = '';
  while (attempt < 2) {
    const seed = pickSeed(rng, language);
    const prompt = buildReviewPrompt({ restaurantName, area, aspects, dishNames, freeText, seed, recentOpenings, styleAnchors });
    const message = await claude.messages.create({
      max_tokens: 200,
      model: AI_MODELS.fast,
      messages: [{ role: 'user', content: prompt }],
    });
    text = message.content?.[0]?.type === 'text' ? message.content[0].text.trim() : '';
    if (text && maxSimilarity(text, recentTexts) < SIMILARITY_THRESHOLD) return text;
    attempt++;
  }
  return text; // keep the last attempt even if similar — never block the customer
}

/** Owner-selectable reply personas — the Shayari Mode family. */
export const PERSONAS = {
  standard: null,
  shayar: 'Reply as a warm 2-line Hindi shayari (Latin script) that rhymes — reference something from their review. Even apologies become graceful couplets.',
  filmy: 'Reply in dramatic Bollywood style — one filmy dialogue-flavoured line referencing their review, then one warm normal line. Fun, never cringe.',
  nawabi: 'Reply in royal Lucknowi andaaz — "aap", "janaab", "nawazish", refined and gracious, 2 short lines.',
  tapori: 'Reply in friendly Mumbai tapori style — "boss", "ekdum", "bindaas", playful but respectful, 2 short lines.',
};

function buildReplyPrompt({ restaurantName, reviewText, rating, authorName, language, persona }) {
  const lang = LANGUAGES[language] || LANGUAGES.english;
  const personaLine = PERSONAS[persona] || null;
  return [
    `You are the owner of ${restaurantName}, replying to a Google review. Write ONE short reply (1-3 sentences).`,
    '',
    `Review${rating ? ` (${rating} stars)` : ''}${authorName ? ` by ${authorName}` : ''}: "${reviewText}"`,
    '',
    'Rules:',
    personaLine ? `- Style: ${personaLine}` : `- Language: ${lang.hint}`,
    '- Thank them genuinely and address something specific they mentioned.',
    '- For a critical review: apologize sincerely, no excuses, invite them back.',
    '- Never promise discounts, offers, or compensation.',
    '- Sound like a real owner, warm and human — not a corporate template.',
    '- Output only the reply text, nothing else.',
  ].join('\n');
}

/**
 * Owner-side assisted replies: 2 drafts. With a persona set (Shayari Mode etc.)
 * both drafts speak in that voice; otherwise Hinglish + English.
 * @param {{restaurantName, reviewText, rating?, authorName?, persona?}} input
 * @param {{claude?}} deps — injectable for tests
 */
export async function generateReplyDrafts(input, deps = {}) {
  const claude = deps.claude || realClient;
  const out = [];
  for (const language of ['hinglish', 'english']) {
    const message = await claude.messages.create({
      max_tokens: 150,
      model: AI_MODELS.fast,
      messages: [{ role: 'user', content: buildReplyPrompt({ ...input, language }) }],
    });
    out.push(message.content?.[0]?.type === 'text' ? message.content[0].text.trim() : '');
  }
  return out;
}

/**
 * Customer-side "likhwa do shayari mein": one playful 2-4 line couplet review
 * (Latin-script Hindi, rhyming, genuine — still no SEO phrases/offers).
 */
export async function generateShayariVariant(input, deps = {}) {
  const claude = deps.claude || realClient;
  const dishLine = input.dishNames?.length ? ` Mention: ${input.dishNames.join(', ')}.` : '';
  const prompt = [
    `Write a Google review for ${input.restaurantName} as a playful 2-4 line Hindi shayari in Latin script that rhymes.`,
    `The customer loved: ${(input.aspects || []).join(', ') || 'the experience'}.${dishLine}`,
    input.freeText ? `Their words: "${input.freeText}"` : '',
    'Rules: genuine and warm, no discounts/offers mentioned, no "best in <area>" phrasing, output only the shayari.',
  ].filter(Boolean).join('\n');
  const message = await claude.messages.create({
    max_tokens: 200,
    model: AI_MODELS.fast,
    messages: [{ role: 'user', content: prompt }],
  });
  return message.content?.[0]?.type === 'text' ? message.content[0].text.trim() : '';
}

/**
 * Generate the 2 review variants (index 0 Hinglish-leaning, index 1 English-leaning).
 * @param {{restaurantName, area, aspects, dishNames, freeText, recentTexts}} input
 * @param {{claude?, rng?}} deps — injectable for tests
 */
export async function generateReviewVariants(input, deps = {}) {
  const claude = deps.claude || realClient;
  const rng = deps.rng || Math.random;
  const hinglish = await generateOne({ ...input, language: 'hinglish' }, { claude, rng });
  const english = await generateOne(
    { ...input, language: 'english', recentTexts: [...(input.recentTexts || []), hinglish] },
    { claude, rng }
  );
  return [hinglish, english];
}
