/**
 * B4.2 (#208) — composeMessage: facts in, WhatsApp text out.
 *
 * A wrong number in an owner's note destroys trust faster than a dull one, so
 * the template is the default and the model has to earn its place: one call
 * per message, charged to the brain LLM budget, and its text is thrown away
 * on any doubt — empty, emoji, too long, or a digit the facts do not hold.
 * Alerts never go to the model at all.
 *
 * Pure orchestration, no DB. Never throws for model or budget trouble; the
 * reason the template was used comes back in `reason` so B4.3 can log it.
 * A programmer error (unknown kind) still throws.
 */
import { checkAndIncrementBrainBudget } from '../brainBudget.js';
import { checkDigits } from './composer/digitGuard.js';
import { phrase } from './composer/llm.js';
import { renderTemplate, nightBody, firstLink, NIGHT_QUESTION, pickLang } from './composer/templates.js';

export const COMPOSER_MAX_CHARS = 600;
const KINDS = Object.freeze(['morning', 'night', 'monday', 'alert']);
const EMOJI = /\p{Extended_Pictographic}/u;

/** Why the model's text cannot be used, or null if it can. Order: empty, emoji, length, digits. */
function rejectReason(text, { oneLine, items, tz }) {
  if (!text) return 'empty_llm';
  if (EMOJI.test(text)) return 'guard_emoji';
  if (text.length > COMPOSER_MAX_CHARS || (oneLine && text.includes('\n'))) return 'guard_length';
  const facts = {
    bodies: items.map((i) => i?.body),
    facts: items.map((i) => i?.facts),
    deepLinks: items.map((i) => i?.deepLink),
  };
  if (!checkDigits(text, facts, { tz }).ok) return 'guard_digits';
  return null;
}

/**
 * @returns {Promise<{ text: string, via: 'llm'|'template', reason: string|null, llmCalls: 0|1 }>}
 */
export async function composeMessage({ kind, items } = {}, ctx = {}) {
  if (!KINDS.includes(kind)) throw new TypeError(`composeMessage: unknown kind ${JSON.stringify(kind)}`);
  const list = Array.isArray(items) ? items : [];
  const lang = pickLang(ctx.lang);
  const audience = ctx.audience === 'manager' ? 'manager' : 'owner';
  const { name = null, tz, llm, checkBudget = checkAndIncrementBrainBudget } = ctx;

  const template = (reason, llmCalls) => ({
    text: renderTemplate({ kind, lang, audience, name, items: list }),
    via: 'template',
    reason,
    llmCalls,
  });

  if (kind === 'alert') return template('alert_kind', 0);

  const restaurantId = ctx.budget?.restaurantId ?? list[0]?.outletId;
  let allowed = false;
  try {
    allowed = (await checkBudget(restaurantId, ctx.budget?.planTier, 'llm'))?.allowed === true;
  } catch {
    allowed = false;
  }
  if (!allowed) return template('budget', 0);

  let raw;
  try {
    raw = await phrase({ kind, lang, audience, name, items: list }, { llm });
  } catch (e) {
    return template(e?.code === 'llm_timeout' ? 'llm_timeout' : 'llm_error', 1);
  }
  const text = typeof raw === 'string' ? raw.trim() : '';
  const oneLine = kind === 'night';
  const reason = rejectReason(text, { oneLine, items: list, tz });
  if (reason) return template(reason, 1);

  const out = oneLine
    ? [nightBody({ items: list }), text, NIGHT_QUESTION[audience][lang]]
    : [text, firstLink(list)];
  return { text: out.filter(Boolean).join('\n'), via: 'llm', reason: null, llmCalls: 1 };
}
