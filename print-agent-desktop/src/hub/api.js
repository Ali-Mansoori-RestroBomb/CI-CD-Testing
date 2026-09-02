// print-agent-desktop/src/hub/api.js
import express from 'express';
import { readSnapshot } from './snapshotStore.js';

export const HUB_COOKIE = 'rb_hub_auth';

/**
 * Menu category display order (#12) — duplicated from
 * server/src/controllers/menu.controller.js's `listCategories` (via
 * server/src/utils/categoryOrder.js), the same way that file is itself already
 * duplicated into client/src/utils/categoryOrder.js: the agent cannot share a
 * module across the server/client/agent boundary (no new dependency, no reach
 * into a sibling package pkg would not bundle), so the rule is copied here
 * verbatim instead. Any category present in `saved` comes first, in that exact
 * order; the rest follow alphabetically. Change one copy, change all three —
 * see hubApi.test.js's order-categories tests for the shape/ordering parity check.
 *
 * @param {string[]} categories categories actually present on the menu
 * @param {string[]} [saved]    settings.categoryOrder
 * @returns {string[]}
 */
function orderCategories(categories, saved) {
  const present = [...new Set((categories || []).filter(Boolean))];
  const order = Array.isArray(saved) ? saved : [];

  const ranked = order.filter((c) => present.includes(c));
  const rest = present
    .filter((c) => !ranked.includes(c))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  return [...ranked, ...rest];
}

/**
 * Parse one cookie without pulling in cookie-parser — the agent takes no new deps.
 *
 * Resolves first-wins on a duplicate name (returns on the first match found while
 * scanning left to right), which differs from the last-wins convention some parsers
 * use — worth knowing if a caller ever sends the cookie twice.
 */
function readCookie(req, name) {
  const raw = req.headers?.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) {
      try {
        return decodeURIComponent(v.join('='));
      } catch {
        // Malformed percent-encoding (e.g. a bare "%"). Fail closed — treat it the
        // same as no cookie at all rather than letting URIError bubble up as a 500
        // with a stack trace, on a path that requires no session to reach.
        return null;
      }
    }
  }
  return null;
}

/**
 * The read-only API the POS talks to while it is on the hub.
 *
 * Paths and response shapes deliberately mirror the cloud's, so the dashboard needs
 * no changes: it asks for `/api/v1/restaurants/me` exactly as it always does and does
 * not know or care who answered.
 *
 * Everything here is served from the snapshot. Nothing is computed, and nothing is
 * written — writes arrive with the op-log in the next plan.
 */
export function createHubApi({ snapshotDir, auth }) {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  const requireSession = (req, res, next) => {
    const session = auth.verify(readCookie(req, HUB_COOKIE));
    if (!session) return res.status(401).json({ error: 'Not signed in' });
    req.hubUser = session.user;
    next();
  };

  const snapshot = () => readSnapshot(snapshotDir);

  router.post('/auth/login', async (req, res) => {
    const identifier = req.body?.email || req.body?.phone || req.body?.identifier;
    const result = await auth.login(identifier, req.body?.password);
    // `login()` returns null on a plain miss and `{ error: 'ambiguous' }` when two
    // roster entries share an identifier — neither is a session. Same 401 message
    // either way: it must not tell a caller on the shop wifi WHICH case it was, or
    // that would itself leak that a given email appears twice in the roster.
    if (!result || result.error) return res.status(401).json({ error: 'Could not sign you in' });
    // HttpOnly so a script on the page cannot read it, mirroring the cloud. No Secure
    // flag: this origin is plain http by necessity, and setting it would stop the
    // cookie being stored at all.
    res.setHeader('Set-Cookie',
      `${HUB_COOKIE}=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Lax`);
    res.json({ user: result.user });
  });

  router.post('/auth/logout', (req, res) => {
    auth.logout(readCookie(req, HUB_COOKIE));
    res.setHeader('Set-Cookie', `${HUB_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireSession, (req, res) => res.json({ user: req.hubUser }));

  /**
   * The client addresses the restaurant BOTH ways — `/restaurants/me/...` and
   * `/restaurants/<id>/...` — depending on the screen (`QsrPosPage` uses the id for
   * the menu and `me` for frequent items, in adjacent lines). A hub serves exactly one
   * shop, so `:rid` is accepted and ignored rather than matched; refusing an id we did
   * not expect would break half the POS for no gain.
   */
  const RID = '/restaurants/:rid';
  const withSnapshot = (handler) => [requireSession, (req, res) => {
    const snap = snapshot();
    if (!snap) return res.status(503).json({ error: 'The hub has no copy of this shop yet' });
    handler(snap, req, res);
  }];

  router.get(`${RID}`, ...withSnapshot((snap, _req, res) => res.json(snap.restaurant)));

  // Bare arrays, matching the cloud's controllers exactly (menu.controller.js's
  // getOrderItems, table.controller.js's list) — not `{ items: [...] }` /
  // `{ tables: [...] }`. Callers that don't shape-check (TakeOrderPage.jsx among
  // them) call .find/.filter/.map straight on the response; wrapping it would 200
  // and then crash the page on the very first array method.
  router.get(`${RID}/menu/order-items`, ...withSnapshot((snap, _req, res) => res.json(snap.menuItems)));

  // Also a bare array (menu.controller.js's listCategories sends `res.json(orderCategories(...))`
  // directly, not `{ categories: [...] }`). Without this route, TakeOrderPage.jsx's
  // `Promise.all([...order-items, ...order-categories])` rejects on the hub's 503
  // catch-all and the menu never loads at all, even though order-items alone is fine.
  router.get(`${RID}/menu/order-categories`, ...withSnapshot((snap, _req, res) =>
    res.json(orderCategories(snap.categories, snap.restaurant?.settings?.categoryOrder))));

  router.get(`${RID}/tables`, ...withSnapshot((snap, _req, res) => res.json(snap.tables)));

  router.get(`${RID}/frequent-items`, ...withSnapshot((_snap, _req, res) => res.json([])));

  return router;
}
