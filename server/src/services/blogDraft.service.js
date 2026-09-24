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
  if (match) {
    const meta = {};
    for (const [, key, value] of match[1].matchAll(/^([a-zA-Z]+):\s*(.*)$/gm)) {
      meta[key] = value.trim();
    }
    return { meta, body: match[2].trim() };
  }

  // Opened a fence but never closed it: the reply is not "no frontmatter",
  // it's a truncated/malformed one. Falling through to "the whole reply is
  // the body" would leak the frontmatter lines into the post and blank out
  // metaTitle/metaDescription. The fault is upstream (the model), not the
  // post being saved, so this is thrown rather than silently degraded.
  if (/^---\r?\n/.test(text)) {
    const err = new Error('The model opened a frontmatter fence but never closed it');
    err.status = 502;
    throw err;
  }

  // Genuinely no frontmatter at all: the whole reply is the body. Kept
  // exactly as before — this fallback is intentional and tested.
  return { meta: {}, body: text.trim() };
}

/** '' and undefined both mean "the model didn't supply this" — never ''. */
function blankToUndefined(value) {
  const trimmed = (value || '').trim();
  return trimmed || undefined;
}

/**
 * Turn a provider error into something a writer can act on. The SDK's own
 * message is the raw HTTP body (`400 {"type":"error",…}`), which used to reach
 * the editor verbatim; it is logged here instead. Always 503: the draft could
 * not be made for a reason outside the writer's request.
 */
function providerFailure(err) {
  const kind = err?.error?.error?.type;
  const detail = String(err?.error?.error?.message || err?.message || '');
  console.error(`[blogDraft] provider failed (${err?.status ?? 'no status'} ${kind ?? ''}): ${detail}`);

  let message;
  if (/credit balance/i.test(detail)) {
    message = 'AI drafting is unavailable: the AI account is out of credit. Write the post by hand, or ask an admin to top up the account.';
  } else if (err?.status === 401 || err?.status === 403 || kind === 'authentication_error' || kind === 'permission_error') {
    message = 'AI drafting is not set up on this server. Write the post by hand for now.';
  } else if (err?.status === 429 || err?.status === 529 || kind === 'rate_limit_error' || kind === 'overloaded_error') {
    message = 'The AI service is busy. Try again in a minute.';
  } else {
    message = 'The AI draft could not be generated right now. Try again in a minute, or write the post by hand.';
  }
  const out = new Error(message);
  out.status = 503;
  return out;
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
  if (!(await checkBudget())) {
    const err = new Error('The daily AI drafting limit has been reached. Try again tomorrow.');
    err.status = 429;
    throw err;
  }

  let response;
  try {
    response = await client.messages.create({
      model: AI_MODELS.smart,
      max_tokens: MAX_TOKENS,
      messages: [{ role: 'user', content: buildDraftPrompt({ title, keywords, category }) }],
    });
  } catch (err) {
    throw providerFailure(err);
  }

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
    // policy violation to fix by hand. A blank result becomes `undefined`,
    // never `''` — savePost's applyWritable only overwrites a field the data
    // actually carries, so `undefined` leaves whatever the editor already
    // set alone instead of wiping it.
    metaTitle: blankToUndefined((meta.metaTitle || '').replace(/\s*\|\s*RestroBomb\s*$/i, '')),
    metaDescription: blankToUndefined(meta.metaDescription),
  };
}
