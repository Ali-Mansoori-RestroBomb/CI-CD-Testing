import { resolveScope, decideAsk, decideIntent } from './scope.js';
import { classifyAsk } from './askDomain.js';
import { renderLine } from '../voice/lines.js';

// The floor grammar turns any unmatched speech into an item to add, so these two
// intents are where a question lands when it was not a command at all
// ("aaj kitna sale hua" parses as add_item). They get the ask check too.
const FALLBACK_INTENTS = new Set(['add_item', 'add_multi']);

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
   * @returns {Promise<{ scope: object, refusal: null | { speak: string, decision: object } }>}
   *   refusal null = go ahead. The scope comes back so the caller can judge
   *   follow-on steps (a retried sentence, the LLM fallback) against it.
   */
  async function check(req, { transcript, route }) {
    const scope = await scopeFor(req);
    const freeText = route.kind !== 'command' || FALLBACK_INTENTS.has(route.intent);

    let decision = null;
    let kind = null;
    const ask = freeText ? classifyAsk(transcript) : null;
    if (ask) {
      kind = 'ask';
      decision = decideAsk(scope, ask, { outletId: req.params.restaurantId });
    }
    if ((!decision || decision.allowed) && route.kind === 'command') {
      kind = 'intent';
      decision = decideIntent(scope, route.intent);
    }
    if (!decision || decision.allowed) return { scope, refusal: null };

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
    return { scope, refusal: { speak, decision } };
  }

  return { check };
}
