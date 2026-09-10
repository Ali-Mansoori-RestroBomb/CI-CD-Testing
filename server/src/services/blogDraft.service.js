/**
 * First drafts.
 *
 * The model writes into the same editor as a human and lands in the same
 * `draft` state, so review is one gate rather than two. The prompt carries the
 * editorial policy, but a model will still invent a plausible statistic and the
 * validator cannot catch one — that is what the review gate is for, and why the
 * review queue flags AI-drafted posts.
 */

import defaultClient, { AI_MODELS } from './claudeClient.js';
import { COMPETITOR_PATTERN, BLOG_CATEGORIES } from './blogPolicy.js';
import { checkAndIncrement } from './claudeBudget.js';

const MAX_TOKENS = 8000;

export function buildDraftPrompt({ title, keywords = [], category }) {
  return `You are drafting a post for the RestroBomb blog. RestroBomb is restaurant
software used by Indian cafes and restaurants: QR scan-to-order, a kitchen
display, inventory, and analytics.

Working title: ${title}
Category: ${category} (one of: ${BLOG_CATEGORIES.join(', ')})
Target keywords: ${keywords.length ? keywords.join(', ') : '(none given)'}

House style:
- Write for an owner-operator who is busy and skeptical. Concrete over abstract.
- Indian context: rupees, Indian cities, Indian food-service realities.
- Short paragraphs. Descriptive H2 headings. No filler introductions.

Hard rules:
- Do NOT name competitors (${COMPETITOR_PATTERN.source.replace(/\\b|\(|\)/g, '')}) anywhere in the title or metadata.
- Do NOT put "| RestroBomb" in the metaTitle; the site template appends the brand.
- Do NOT invent statistics, research findings, citations, customer quotes or
  reviews. If a claim needs a number you do not have, write the claim without
  the number rather than fabricating one.

Format your reply exactly as Markdown with YAML frontmatter:

---
metaTitle: <under 60 characters, no brand suffix>
metaDescription: <under 155 characters>
---
<the post body as Markdown>

In the body you may use these components and no others:
<Callout>, <Stat>, <Compare>, <CTA>, <Figure>.`;
}

/** Pull `key: value` pairs out of a leading --- fenced block. */
function splitFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: text.trim() };
  const meta = {};
  for (const [, key, value] of match[1].matchAll(/^([a-zA-Z]+):\s*(.*)$/gm)) {
    meta[key] = value.trim();
  }
  return { meta, body: match[2].trim() };
}

/**
 * Route through the platform's daily Claude-call cap before spending a
 * (smart-model, up-to-8000-output-token) call. `checkAndIncrement` is the
 * global, non-restaurant-scoped guard in claudeBudget.js gated by
 * `CLAUDE_DAILY_MAX_CALLS` — the other guard in that module,
 * `checkAndIncrementBudget(restaurantId, planTier)`, is strictly
 * per-restaurant and CMS posts have no restaurant, so it does not fit here.
 * `checkBudget` is injectable the same way `client` is, so tests can force a
 * refusal without touching real budget state.
 */
export async function draftPost({
  title, keywords = [], category, client = defaultClient, checkBudget = checkAndIncrement,
}) {
  if (!checkBudget()) {
    const err = new Error('The daily AI drafting limit has been reached. Try again tomorrow.');
    err.status = 429;
    throw err;
  }

  const response = await client.messages.create({
    model: AI_MODELS.smart,
    max_tokens: MAX_TOKENS,
    messages: [{ role: 'user', content: buildDraftPrompt({ title, keywords, category }) }],
  });

  const text = (response.content || [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();

  if (!text) throw new Error('The model returned an empty draft');

  const { meta, body } = splitFrontmatter(text);
  if (!body) throw new Error('The model returned no draft body');

  return {
    body,
    // Strip a brand suffix the model added rather than handing the writer a
    // policy violation to fix by hand.
    metaTitle: (meta.metaTitle || '').replace(/\s*\|\s*RestroBomb\s*$/i, '').trim(),
    metaDescription: (meta.metaDescription || '').trim(),
  };
}
