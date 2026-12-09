/**
 * PERF-005: take the Session read, the lastActive write and the plan read off
 * the per-request path.
 *
 * Every authenticated request used to do three Mongo round trips before its
 * handler ran: `Session.findOne({ tokenHash })`, a fire-and-forget
 * `Session.updateOne({ lastActive })`, and `Restaurant.findById().select('plan')`
 * in requireActivePlan / requirePlanFeature. On a single-process server polled
 * by every till, that is most of the Mongo traffic and a good share of the CPU.
 *
 * Sessions: a VALID session is remembered for `sessionTtlMs` (30 s). Unknown or
 * revoked sessions are never cached. Every Session write through Mongoose other
 * than a pure lastActive update flushes the whole session cache (see
 * models/plugins/authCacheInvalidation.js) — revocations filter by userId,
 * restaurantId or tokenHash and there are a dozen of them, so the next request
 * after ANY revoke path is checked against Mongo again. The TTL only bounds
 * writes that bypass Mongoose (the 30-day TTL index deleting old sessions).
 *
 * lastActive: written at most once per `lastActiveWriteMs` (60 s) per session.
 * Its readers are the active-sessions list (sort) and a 30-day cleanup cron.
 *
 * Plan: `{ _id, plan }` per restaurant for `planTtlMs` (30 s). The expiry
 * comparison still runs against the current time on every request; only the
 * document is reused. Any Restaurant write that touches `plan` invalidates that
 * restaurant (or all, when the write doesn't name one).
 *
 * In-process only, so it turns itself off in a cluster worker (a revoke in
 * another worker would not flush this one). `AUTH_CACHE_DISABLED=1` is the kill
 * switch.
 */
import cluster from 'node:cluster';
import mongoose from 'mongoose';

// Resolved at call time, not imported: the models' invalidation plugin imports
// this module, so importing the models here would be a cycle.
const Session = { findOne: (...a) => mongoose.model('Session').findOne(...a), updateOne: (...a) => mongoose.model('Session').updateOne(...a) };
const Restaurant = { findById: (...a) => mongoose.model('Restaurant').findById(...a) };

const DEFAULTS = { sessionTtlMs: 30_000, lastActiveWriteMs: 60_000, planTtlMs: 30_000 };
const MAX_ENTRIES = 20_000;
const SWEEP_MS = 60_000;

function initiallyDisabled() {
  return process.env.AUTH_CACHE_DISABLED === '1' || cluster.isWorker;
}

const state = {
  disabled: initiallyDisabled(),
  ...DEFAULTS,
  sessions: new Map(), // tokenHash -> { at }
  lastActiveWrites: new Map(), // tokenHash -> ms of last write
  plans: new Map(), // restaurantId -> { at, doc }
  // Bumped on every flush so a lookup that started before a revoke can't
  // re-cache the pre-revoke answer after it.
  sessionEpoch: 0,
  planEpoch: 0,
  planEpochs: new Map(), // restaurantId -> number
};

function capped(map) {
  if (map.size > MAX_ENTRIES) map.clear();
}

/** @returns {Promise<object|null>} the session (lean) if it exists and isn't revoked */
export async function getActiveSession(tokenHash) {
  if (!state.disabled) {
    const hit = state.sessions.get(tokenHash);
    if (hit && Date.now() - hit.at < state.sessionTtlMs) return hit.session;
  }
  const epoch = state.sessionEpoch;
  const session = await Session.findOne({ tokenHash }).lean();
  if (!session || session.isRevoked) {
    state.sessions.delete(tokenHash);
    return null;
  }
  if (!state.disabled && epoch === state.sessionEpoch) {
    capped(state.sessions);
    state.sessions.set(tokenHash, { at: Date.now(), session });
  }
  return session;
}

/** Fire-and-forget; skips the write if this session was touched recently. */
export function touchLastActive(tokenHash) {
  const now = Date.now();
  if (!state.disabled) {
    const last = state.lastActiveWrites.get(tokenHash);
    if (last && now - last < state.lastActiveWriteMs) return;
    capped(state.lastActiveWrites);
    state.lastActiveWrites.set(tokenHash, now);
  }
  Session.updateOne({ tokenHash }, { lastActive: new Date(now) }).catch(() => {});
}

export function flushSessions() {
  state.sessionEpoch += 1;
  state.sessions.clear();
}

function planEpochOf(rid) {
  return `${state.planEpoch}:${state.planEpochs.get(rid) || 0}`;
}

/** @returns {Promise<{_id, plan}|null>} */
export async function getRestaurantPlan(restaurantId) {
  const rid = String(restaurantId);
  if (!state.disabled) {
    const hit = state.plans.get(rid);
    if (hit && Date.now() - hit.at < state.planTtlMs) return hit.doc;
  }
  const epoch = planEpochOf(rid);
  const doc = await Restaurant.findById(restaurantId).select('plan').lean();
  if (!doc) return null;
  if (!state.disabled && epoch === planEpochOf(rid)) {
    capped(state.plans);
    state.plans.set(rid, { at: Date.now(), doc });
  }
  return doc;
}

export function invalidatePlan(restaurantId) {
  if (restaurantId == null) {
    state.planEpoch += 1;
    state.plans.clear();
    return;
  }
  const rid = String(restaurantId);
  state.planEpochs.set(rid, (state.planEpochs.get(rid) || 0) + 1);
  state.plans.delete(rid);
}

export function authCacheStats() {
  return {
    disabled: state.disabled,
    sessionEntries: state.sessions.size,
    planEntries: state.plans.size,
  };
}

/** Test hook. */
export function _resetAuthCache({ disabled, ...overrides } = {}) {
  state.disabled = disabled ?? initiallyDisabled();
  Object.assign(state, DEFAULTS, overrides);
  state.sessions.clear();
  state.lastActiveWrites.clear();
  state.plans.clear();
  state.planEpochs.clear();
  state.sessionEpoch = 0;
  state.planEpoch = 0;
}

if (!state.disabled) {
  const t = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of state.sessions) if (now - v.at >= state.sessionTtlMs) state.sessions.delete(k);
    for (const [k, v] of state.lastActiveWrites) if (now - v >= state.lastActiveWriteMs) state.lastActiveWrites.delete(k);
    for (const [k, v] of state.plans) if (now - v.at >= state.planTtlMs) state.plans.delete(k);
  }, SWEEP_MS);
  t.unref?.();
}
