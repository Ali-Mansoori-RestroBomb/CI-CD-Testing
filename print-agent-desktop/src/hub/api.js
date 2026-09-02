// print-agent-desktop/src/hub/api.js
import express from 'express';
import { readSnapshot } from './snapshotStore.js';

export const HUB_COOKIE = 'rb_hub_auth';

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

  router.get(`${RID}/tables`, ...withSnapshot((snap, _req, res) => res.json(snap.tables)));

  router.get(`${RID}/frequent-items`, ...withSnapshot((_snap, _req, res) => res.json([])));

  return router;
}
