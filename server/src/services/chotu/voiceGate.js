import { resolveScope, decideAsk, decideIntent } from './scope.js';
import { classifyAsk } from './askDomain.js';
import { renderLine } from '../voice/lines.js';

// The floor grammar turns any unmatched speech into an item to add, so these two
// intents are where a question lands when it was not a command at all
// ("aaj kitna sale hua" parses as add_item). They get the ask check too.
const FALLBACK_INTENTS = new Set(['add_item', 'add_multi']);
// "kitna hua" is this cart's total, but so does "aaj ka sale kitna hua" parse: without
// this a report question reached the cart total, passed the orders check, and a
// manager with Reports removed was still answered (#266 bug 7). A read of the cart
// stays a read of the cart unless the words are about the business.
const READ_INTENTS = new Set(['query_total', 'query_order']);
const BUSINESS_DOMAINS = new Set(['sales', 'money', 'staff', 'stock']);
// A status or availability reading is narrower than an ask, so once allowed it keeps
// its own answer. It is still judged: a chef may not ask for table 4's bill.
const OWN_ANSWER_KINDS = new Set(['order_status', 'availability', 'wake', 'none']);

function askIn(transcript, route) {
  if (route.kind !== 'command') return classifyAsk(transcript);
  if (FALLBACK_INTENTS.has(route.intent)) return classifyAsk(transcript);
  if (READ_INTENTS.has(route.intent)) {
    const ask = classifyAsk(transcript);
    return ask && BUSINESS_DOMAINS.has(ask.domain) ? ask : null;
  }
  return null;
}

/**
 * The C9 gate both voice controllers run an utterance through, after routing
 * and before acting. Holds no role logic of its own — every decision is
 * scope.js's.
 *
 * @param {{ loadRestaurant: (rid) => Promise<object|null>, audit: (row) => Promise<unknown> }} deps
 *   loadRestaurant returns the fields scope.js needs (plan, settings.smartFeatures, flags).
 */
export function makeScopeGate({ loadRestaurant, audit }) {
  async function scopeFor(req) {
    const restaurant = await loadRestaurant(req.params.restaurantId).catch(() => null);
    return resolveScope({
      role: req.user?.role,
      modulePerms: req.user?.modulePerms,
      restaurant,
      outletId: req.user?.restaurantId,
      flags: restaurant?.flags || {},
    });
  }

  /**
   * @returns {Promise<{ scope: object, refusal: null | { speak: string, decision: object }, ask: null | object }>}
   *   refusal null = go ahead. The scope comes back so the caller can judge
   *   follow-on steps (a retried sentence, the LLM fallback) against it. `ask` set
   *   means this was a permitted question, to be answered and not acted on.
   */
  async function check(req, { transcript, route }) {
    const scope = await scopeFor(req);

    let decision = null;
    let kind = null;
    const ask = askIn(transcript, route);
    if (ask) {
      kind = 'ask';
      decision = decideAsk(scope, ask, { outletId: req.params.restaurantId });
      // A permitted question is not judged as an order: "pancake ki recipe batao"
      // parses as add_item, and a manager without punch was refused for asking it.
      if (decision.allowed) return { scope, refusal: null, ask: OWN_ANSWER_KINDS.has(route.kind) ? null : ask };
    } else if (route.kind === 'command') {
      kind = 'intent';
      decision = decideIntent(scope, route.intent);
    }
    if (!decision || decision.allowed) return { scope, refusal: null, ask: null };

    const speak = renderLine('floor_scope_refusal', decision).text;
    await audit({
      restaurantId: req.params.restaurantId,
      staffId: req.user?.id ? String(req.user.id) : null,
      role: req.user?.role || null,
      surface: scope.surface,
      transcript,
      kind,
      domain: decision.domain || null,
      topic: decision.topic || null,
      intent: decision.intent || null,
      reason: decision.reason,
      redirectTo: decision.redirectTo || null,
    }).catch((err) => console.error('[chotu] scope audit failed:', err.message));
    return { scope, refusal: { speak, decision }, ask: null };
  }

  return { check };
}
