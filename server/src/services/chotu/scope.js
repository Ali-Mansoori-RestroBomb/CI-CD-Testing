/**
 * Contract C9 — one scope. What Chotu may say to, and do for, this person.
 *
 * The rule (product owner, 2026-10-10): Chotu never tells anyone what the app
 * would not show them. So nothing here is a hand-written role table: reach is
 * read from ROLE_MATRIX / FEATURE_MATRIX, which are derived from the route
 * guards themselves, then narrowed by the member's module ticks exactly as
 * enforceModulePermissions narrows HTTP access. If the app hides Reports from
 * someone, Chotu will not read them a sales number.
 *
 * Every voice handler asks this module; none checks a role itself. It is an
 * earlier, friendlier gate — the brain endpoints keep their own server guards
 * (requireOwnerOrManager, plan features) regardless.
 *
 * Spec: PRD §5.2 (F1b) · §5.3 acceptance · contract C9.
 */
import { ROLE_MATRIX, FEATURE_MATRIX } from '../../config/roleMatrix.js';
import { hasPlanFeature } from '../../config/plans.js';
import { CUSTOM_ROLE } from '../../middleware/modulePermissions.middleware.js';
import { surfaceForRole } from '../voice/surfaceForRole.js';

const OWNER_ONLY = Object.freeze({ ownerOnly: true });

/** What the app requires to show each knowledge domain. */
const DOMAIN_NEEDS = Object.freeze({
  menu: { module: 'menu' },
  tables: { module: 'orders', feature: 'tables' },
  orders: { module: 'orders', feature: 'orders' },
  kitchen: { module: 'orders', feature: 'orders' },
  stock: { module: 'inventory' },
  sales: { module: 'reports' },
  staff: { module: 'team' },
  money: { module: 'reports' },
  // Chotu is not a general assistant; only the owner gets small talk.
  outside: OWNER_ONLY,
});

/**
 * Domains a built-in role may ASK about beyond what the app's matrix shows.
 * Kept to a short, cited list: each entry is a product decision, not a guess.
 * Asking only — it grants no grammar intents, and a custom role still goes by
 * its ticks alone.
 *
 * kitchen -> menu (PRD §5.1, §7): a chef asks what is in the special or how a
 * dish is made. The app closes the Menu module to the kitchen because it is
 * where prices and availability are EDITED, not because the dishes are secret.
 */
const PRD_ASK_GRANTS = Object.freeze({
  kitchen: Object.freeze(['menu']),
});

/** Topics where the app draws a finer line than the domain. */
const TOPIC_NEEDS = Object.freeze({
  wages: OWNER_ONLY, // every /hr/payroll route is requireOwner
  leak_watch: OWNER_ONLY, // sensitive leak-watch notes are owner-only
  review_radar: OWNER_ONLY,
  // B9.4 (#222): the one note that is about the person rather than the shop
  // ("aap 11 din se nahi ruke"). It belongs to no module, so it would fall
  // through `noteTopics` and be routable to nobody at all — and a rest nudge
  // forwarded to staff reads as surveillance coming from software.
  wellbeing: OWNER_ONLY,
  chotu_trial: OWNER_ONLY,
});

/** "How do I grow sales?" is the AI-insights surface: Reports > AI insights, on a plan with brainAsk. */
const ADVICE_NEEDS = Object.freeze({ module: 'reports', feature: 'brain', planFeature: 'brainAsk' });

const PUNCH = { module: 'orders', action: 'punch', write: true };
const FLOOR_INTENTS = {
  repeat_order: { module: 'orders', feature: 'orders' },
  add_item: PUNCH, add_multi: PUNCH, add_note: PUNCH, apply_offer: PUNCH, cancel_order: PUNCH,
  hold_order: PUNCH, mode_delivery: PUNCH, mode_dinein: PUNCH, mode_takeaway: PUNCH,
  open_counter: PUNCH, open_table: PUNCH, punch: PUNCH, remove_item: PUNCH,
  set_customer: PUNCH, set_quantity: PUNCH,
  settle: { module: 'orders', action: 'settle', write: true },
  print: { module: 'orders', action: 'print', write: true },
  query_total: { module: 'orders', feature: 'orders' },
  query_order: { module: 'orders', feature: 'orders' },
  query_category: { module: 'menu' },
  query_variants: { module: 'menu' },
};
const STATUS = { module: 'orders', action: 'status', write: true };
const KITCHEN_INTENTS = {
  done: STATUS, hold: STATUS, skip: STATUS,
  next: { module: 'orders', feature: 'orders' },
  repeat: { module: 'orders', feature: 'orders' },
};
const INTENT_NEEDS = Object.freeze({
  ...Object.fromEntries(Object.entries(FLOOR_INTENTS).map(([k, v]) => [k, { ...v, surface: 'floor' }])),
  ...Object.fromEntries(Object.entries(KITCHEN_INTENTS).map(([k, v]) => [k, { ...v, surface: 'kitchen' }])),
});

export const KNOWN_DOMAINS = Object.freeze(Object.keys(DOMAIN_NEEDS));
export const KNOWN_INTENTS = Object.freeze(Object.keys(INTENT_NEEDS));

/** The app's own reach for a built-in role: feature level where the matrix has one. */
function matrixLevel(role, { module, feature }) {
  const byFeature = feature && FEATURE_MATRIX[module]?.[feature];
  if (byFeature) return byFeature[role] || 'none';
  return ROLE_MATRIX[module]?.[role] || 'none';
}

/** Do the member's ticks grant this? Same keys enforceModulePermissions honours. */
function ticksGrant(perms, { module, feature, action, write }) {
  if (perms.includes(module)) return true;
  if (feature && perms.includes(`${module}:${feature}`)) return true;
  if (action && perms.includes(`${module}:${action}`)) return true;
  return !write && perms.includes(`${module}:view`);
}

function reaches(ctx, need) {
  if (ctx.role === 'owner') return true;
  if (need.ownerOnly) return false;
  if (ctx.role === CUSTOM_ROLE) return ticksGrant(ctx.perms, need); // allow-list, nothing implied
  if (matrixLevel(ctx.role, need) === 'none') return false;
  // Ticks only ever subtract from what the role already reaches.
  return ctx.perms.length === 0 || ticksGrant(ctx.perms, need);
}

/**
 * @param {{ role: string, modulePerms?: string[], restaurant?: object, outletId: string, flags?: object }} input
 *   `restaurant` carries `plan` (and `settings.smartFeatures`) for plan checks.
 *   `flags` is accepted for the slices that will gate on one (C5); no F1b
 *   decision depends on a flag.
 */
export function resolveScope({ role, modulePerms = [], restaurant = null, outletId, flags = {} } = {}) {
  const known = role === 'owner' || role === CUSTOM_ROLE || Object.values(ROLE_MATRIX).some((m) => role in m);
  const ctx = { role: known ? role : null, perms: Array.isArray(modulePerms) ? modulePerms : [] };
  const can = (need) => ctx.role !== null && reaches(ctx, need);
  const surface = surfaceForRole(role);

  const granted = (ctx.role && PRD_ASK_GRANTS[ctx.role]) || [];
  const domains = KNOWN_DOMAINS.filter((d) => granted.includes(d) || can(DOMAIN_NEEDS[d]));
  const intents = KNOWN_INTENTS.filter((i) => {
    const need = INTENT_NEEDS[i];
    // C3: the grammar a person speaks is their surface's. A custom role has no
    // surface and is judged on ticks alone.
    if (surface && need.surface !== surface) return false;
    return can(need);
  });
  const adviceRole = can(ADVICE_NEEDS);
  const advicePlan = hasPlanFeature(restaurant, ADVICE_NEEDS.planFeature);

  return Object.freeze({
    role: ctx.role,
    surface,
    outletId: outletId == null ? null : String(outletId),
    domains: Object.freeze(domains),
    intents: Object.freeze(intents),
    noteTopics: Object.freeze(domains.filter((d) => d !== 'outside')),
    advice: Object.freeze({ role: adviceRole, plan: advicePlan }),
    topics: Object.freeze(Object.keys(TOPIC_NEEDS).filter((t) => can(TOPIC_NEEDS[t]))),
    flags: Object.freeze({ ...flags }),
  });
}

/** Who to send the asker to: the least senior role the app would show it to. */
function redirectFor(scope, ask) {
  for (const role of ['manager', 'owner']) {
    if (role === scope.role) continue;
    // Plan is not the redirect's concern: forRedirect skips the plan check.
    const s = resolveScope({ role, outletId: scope.outletId });
    if (decideAsk(s, ask, { forRedirect: true }).allowed) return role;
  }
  return null;
}

const ALLOW = Object.freeze({ allowed: true });

/**
 * May Chotu answer this ask for this person?
 * @param {object} scope   from resolveScope
 * @param {null|{domain:string, topic?:string, kind:'fact'|'advice'}} ask   from classifyAsk
 * @param {{ outletId?: string }} [opts]   the outlet the ask is about
 * @returns {{ allowed: boolean, reason?: 'outlet'|'role'|'plan', redirectTo?: string|null, domain?: string, topic?: string }}
 */
export function decideAsk(scope, ask, { outletId, forRedirect = false } = {}) {
  if (outletId != null && String(outletId) !== scope.outletId) {
    return { allowed: false, reason: 'outlet', redirectTo: null, domain: ask?.domain };
  }
  // No recognised domain: not this gate's call. The brain endpoints guard it.
  if (!ask) return ALLOW;

  const refuse = (reason) => ({
    allowed: false, reason, domain: ask.domain, ...(ask.topic ? { topic: ask.topic } : {}),
    redirectTo: reason === 'role' && !forRedirect ? redirectFor(scope, ask) : null,
  });

  if (!scope.domains.includes(ask.domain)) return refuse('role');
  if (ask.topic && TOPIC_NEEDS[ask.topic] && !scope.topics.includes(ask.topic)) return refuse('role');
  if (ask.kind === 'advice') {
    if (!scope.advice.role) return refuse('role');
    if (!scope.advice.plan && !forRedirect) return refuse('plan');
  }
  return ALLOW;
}

/** May Chotu carry out this grammar intent for this person? Unknown intents are refused. */
export function decideIntent(scope, intent) {
  if (scope.intents.includes(intent)) return ALLOW;
  return { allowed: false, reason: KNOWN_INTENTS.includes(intent) ? 'role' : 'unknown_intent', intent };
}

/**
 * Notes are delivered only to people whose scope permits the topic.
 * Unknown topics and missing scopes fail closed.
 */
export function canReceiveNote(scope, topic) {
  if (!scope || typeof topic !== 'string' || !topic.trim()) {
    return false;
  }

  // TOPIC_NEEDS FIRST, not an OR of the two lists. `scope.topics` is the finer
  // line the app draws over a domain, so a topic listed there must be judged by
  // it alone — an OR lets the broader `noteTopics` answer first and the finer
  // rule never bites. Today the two sets do not overlap, so both spellings agree
  // on all 81 role x topic pairs; the day someone tightens an existing domain
  // (say `money: OWNER_ONLY`) the OR keeps delivering it to every manager.
  // `decideAsk` already resolves this precedence the same way, and the ask path
  // and the note path must not disagree about the same topic.
  if (Object.hasOwn(TOPIC_NEEDS, topic)) {
    return Array.isArray(scope.topics) && scope.topics.includes(topic);
  }
  return Array.isArray(scope.noteTopics) && scope.noteTopics.includes(topic);
}

/**
 * Resolve the recipient's permissions before routing a note.
 */
export function canRouteNote({
  role,
  modulePerms = [],
  restaurant = null,
  outletId,
  topic,
  flags = {},
} = {}) {
  const scope = resolveScope({
    role,
    modulePerms,
    restaurant,
    outletId,
    flags,
  });

  return canReceiveNote(scope, topic);
}
