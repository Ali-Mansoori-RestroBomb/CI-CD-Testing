// print-agent-desktop/src/hub/api.js
import express from 'express';
import { readSnapshot } from './snapshotStore.js';
import { createLoginLimiter } from './loginLimiter.js';
import { validateOp, WRITE_ROLES } from './ops.js';
import { businessToday } from './businessDay.js';
import { buildActiveByTable } from './tableState.js';
import { buildOrderList } from './orderList.js';
import { buildSessionBill } from './sessionBillView.js';
import { isOfferLiveNow } from './offerTiming.js';
import { routeAndPrint as realRouteAndPrint } from '../printerRouter.js';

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
 * Everything here is served from the snapshot. Nothing is computed here either — the
 * op-log routes below store and forward exactly what the client already built.
 *
 * @param {object} opts
 * @param {string} opts.snapshotDir
 * @param {object} opts.auth
 * @param {object} [opts.loginLimiter]
 * @param {import('./opLog.js').OpLog} [opts.opLog] the shift's op-log (Task 2). Required
 *   for `/hub/ops` to function; omitted callers get a 503 there instead of a throw, so a
 *   hub that has not wired one up yet still serves everything else.
 * @param {(entry: object) => void} [opts.emit] called once an op is durably appended,
 *   AFTER the write — never before, so a screen can never learn about an order that
 *   is not yet on disk. Defaults to a no-op so tests that don't care about fan-out
 *   don't have to supply one.
 * @param {(job: {printerKey: string, escposBytes: Buffer, type?: string}) => Promise<object>}
 *   [opts.routeAndPrint] dispatches a print job to this machine's physical printer
 *   (Task 6). Defaults to the real `printerRouter.routeAndPrint`; injectable so
 *   tests never touch a real printer driver.
 * @param {import('./deviceRegistry.js').DeviceRegistry} [opts.deviceRegistry] the hub's
 *   own record of which device is which till. Required for `/hub/ops` to stamp a
 *   reference on a new order — see that route, and deviceRegistry.js's header, for why
 *   the hub and not the device has to assign it.
 */
export function createHubApi({
  snapshotDir, auth, loginLimiter, opLog, deviceRegistry,
  emit = () => {}, routeAndPrint = realRouteAndPrint,
}) {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  // Defaults to a real limiter so a future direct caller of createHubApi (today
  // there is only server.js, which passes its own so it can be swept on the same
  // timer as auth.sweep()) can't accidentally ship the login route unthrottled.
  loginLimiter = loginLimiter || createLoginLimiter();

  /**
   * Same strict body shape as the cloud's `GET /api/v1/health` (server/src/app.js).
   *
   * `client/src/store/connectionStore.js` pings this path on load and every 10s,
   * and requires `data.server === 'restrobomb' && data.db !== 'disconnected'` before
   * it will call itself online — a bare 200 is not enough. Before this route
   * existed, the hub answered every unimplemented `/api/v1/*` path (this one
   * included) with the catch-all JSON 503 in server.js, so the client's own ping
   * declared the hub offline and every request — including `POST /auth/login` —
   * never left the browser (Critical #1 of the final review: cacheable GETs came
   * from IndexedDB, queueable writes went to the outbox, and login is neither, so
   * it was simply rejected with ERR_OFFLINE forever).
   *
   * `db` is `'not configured'` rather than `'connected'`/`'disconnected'`: the hub
   * has no MongoDB connection of its own to report on (it serves the snapshot, not
   * a database), and the cloud already uses this exact value for the same reason
   * when `MONGODB_URI` is unset — reusing it means the client's `!== 'disconnected'`
   * check passes without inventing a new, undocumented value.
   */
  router.get('/health', (_req, res) => {
    // `undrained`: ops punched on this hub that have not yet reached the cloud. The
    // dashboard reads it before walking a device back to the cloud — going back while
    // orders are still parked here would show the captain a floor with those orders
    // missing. Unauthenticated on purpose (the connection ping has no session) and
    // safe: it is a bare count.
    res.json({
      status: 'ok', ok: true, server: 'restrobomb', db: 'not configured',
      undrained: opLog ? opLog.pendingDrain().length : 0,
    });
  });

  const requireSession = (req, res, next) => {
    const session = auth.verify(readCookie(req, HUB_COOKIE));
    if (!session) return res.status(401).json({ error: 'Not signed in' });
    req.hubUser = session.user;
    next();
  };

  const snapshot = () => readSnapshot(snapshotDir);

  /**
   * Gate a WRITE route (`/hub/ops`, `/hub/print`) on the current snapshot, not the
   * session's own copy of the user taken at login. Three things a 12-hour session
   * sitting in a browser tab cannot know on its own:
   *
   * 1. Whether this device is still the hub. Losing the role deletes snapshot.json
   *    outright (High #5 of the 2A review, snapshotStore.js's `deleteSnapshot`) —
   *    without re-reading it here, a session minted before the demotion would go on
   *    writing against a roster this machine is no longer entitled to hold.
   * 2. Whether this staff member is still on the roster the shop trusts right now,
   *    not the one that existed when they logged in.
   * 3. Whether their role — read fresh from the roster, not from the stale session —
   *    is actually one the cloud lets punch an order.
   *
   * Mirrors `requirePosPunch` (server/src/middleware/auth.middleware.js:163) —
   * owner/manager/supervisor/cashier/captain — because a hub write IS that
   * operation: punching (or printing) an order. See `WRITE_ROLES` in ops.js for why
   * this is `requirePosPunch` and deliberately NOT `requireOrdersTableMap`, which
   * looks like the obvious match but excludes cashier — the primary person standing
   * at a counter till — for reasons that have nothing to do with punching an order.
   * `kitchen` is refused here defensively: `requirePosPunch` excludes it on the
   * cloud too, and the cloud's own snapshot builder's POS_ROLES filter
   * (hubSnapshot.controller.js) would normally keep a kitchen role out of the
   * roster in the first place — but this gate must not depend on that filter
   * having run correctly, so a kitchen entry that somehow reaches the snapshot is
   * still refused, not treated as any-logged-in-role-may-write.
   *
   * A `custom` role is refused outright, never evaluated: the roster carries a
   * `customRoleId` but the snapshot never carries the `CustomRole` preset it points at
   * (hubSnapshot.controller.js leaves it out on purpose — 2A only served reads). There
   * is nothing here to check that role's permissions against, and reading that absence
   * as "allow" would be exactly the fail-open this gate exists to prevent.
   *
   * The SAME refusal applies to ANY roster entry carrying a `customRoleId`, regardless
   * of what `role` it shows — not just `role === 'custom'`. `CustomRole.baseRole` can be
   * `manager|supervisor|kitchen|cashier|captain|accountant` (server/src/models/
   * CustomRole.js), and assigning a preset sets `staff.role = preset.baseRole` and
   * `staff.permissions = undefined` (server/src/controllers/staff.controller.js) — the
   * preset, not an array on the roster row, carries the actual restriction. Without
   * this check, that staff member shows up as `role: 'manager'`, `permissions:
   * undefined`, `customRoleId: '<preset>'` — passing BOTH the `custom` check above and
   * the `permissions.length > 0` check below — and gets a free punch, exactly the
   * restriction-erasure this whole gate exists to prevent, reached through a preset
   * instead of a `permissions` array. `hubSnapshot.controller.js`'s own comment on
   * `customRoleId` predicted this: "2B, which adds writes, must gate on it."
   *
   * A non-custom role whose `permissions` array is non-empty (per-staff module ticks,
   * #28) is refused too, for the same reason. `requirePosPunch` on the cloud runs
   * `enforceModulePermissions` as its third stage: an owner can restrict a manager to
   * (say) Inventory only, and the cloud refuses that manager a punch. Faithfully
   * porting `enforceModulePermissions` here would mean copying its ~500-line route-map
   * (server/src/config/modules.js) into the agent package — a second implementation of
   * that rule, which is exactly the seam this whole design exists to avoid, and it
   * would need a new cross-package dependency `pkg` cannot bundle. So the hub instead
   * DECLINES a restricted staff member outright rather than risk evaluating the
   * restriction wrong: `hubSnapshot.controller.js` already puts `permissions` on the
   * roster, so the hub has the data and must not ignore it — an owner-restricted
   * manager punching freely through the hub would not defer their restriction, it
   * would ERASE it, since hub-replay authenticates by agent token and never re-checks
   * per-op. Under-granting (a legitimately-narrow permission set that WOULD have
   * allowed this specific write on the cloud is refused here too) is the accepted
   * cost; over-granting is not.
   */
  const requireWriteRole = (req, res, next) => {
    const snap = snapshot();
    if (!snap) {
      return res.status(401).json({ error: 'session no longer valid — this hub has no roster to authorise it' });
    }
    const current = (snap.staff || []).find((s) => s.id === req.hubUser?.id);
    if (!current) {
      return res.status(401).json({ error: 'session no longer valid — this staff member is no longer on the roster' });
    }
    if (current.role === 'custom') {
      return res.status(403).json({
        error: 'custom roles cannot write on the hub — the CustomRole permission preset is not in the snapshot, so the hub cannot tell what this role may do',
      });
    }
    if (current.customRoleId) {
      // A base-role preset (role: 'manager' etc. with permissions: undefined,
      // customRoleId set) — the SAME "cannot evaluate the restriction" case as
      // `custom` above, just reached through a preset instead of role itself.
      return res.status(403).json({
        error: 'this staff member is on a custom role preset — the CustomRole permission preset is not in the snapshot, so the hub cannot tell what this role may do',
      });
    }
    if (Array.isArray(current.permissions) && current.permissions.length > 0) {
      return res.status(403).json({
        error: 'this staff member\'s access has been restricted by module permissions, which the hub cannot evaluate — punching and printing are declined here rather than risking over-granting what the owner restricted on the cloud',
      });
    }
    if (!WRITE_ROLES.has(current.role)) {
      return res.status(403).json({ error: `role '${current.role}' cannot punch or print orders on the hub` });
    }
    req.hubUser = current;
    next();
  };

  router.post('/auth/login', async (req, res) => {
    // High/Medium #6: no reverse proxy sits in front of the hub on the LAN, so
    // req.ip is the actual peer address. Checked before the bcrypt comparison
    // below runs, not after — the whole point is to stop the shop's single
    // event loop from paying for a comparison at all once an IP is over budget.
    if (!loginLimiter.check(req.ip)) {
      return res.status(429).json({ error: 'Too many login attempts. Please try again later.' });
    }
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
    //
    // Max-Age matters as much as HttpOnly does here: without one this is a browser
    // SESSION cookie, gone the moment the browser/WebView decides its session ended
    // — which, on a tablet, can mean gone the moment the screen times out and the
    // WebView gets recreated, minutes into a 12h server-side session the cookie was
    // supposed to represent. Jalaram, 2026-09-17: captains re-logging in on the hub
    // roughly every 5 minutes, entirely invisible to the cloud (this cookie's jar
    // never leaves the hub's own origin) — traced to exactly this missing Max-Age.
    res.setHeader('Set-Cookie',
      `${HUB_COOKIE}=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.round(auth.ttlMs / 1000)}`);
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

  // High #3: table.routes.js points BOTH `/tables` and `/tables/for-order` at the
  // exact same handler (`tableController.list`) — for-order is not a distinct
  // read, just a distinct call site (QsrPosPage's table picker). It needs no
  // snapshot content this hub doesn't already have, so it is the same response as
  // `/tables` above. `hasOpenSession`/`qrUrl`, which the cloud's `list` computes
  // from live TableSession data, are genuinely unavailable here — this plan's
  // snapshot never collected open sessions (see the plan doc's out-of-scope note
  // and Plan 2B) — so a table simply never reports `hasOpenSession`, same as it
  // would if the cloud's own query found none open.
  router.get(`${RID}/tables/for-order`, ...withSnapshot((snap, _req, res) => res.json(snap.tables)));

  router.get(`${RID}/frequent-items`, ...withSnapshot((_snap, _req, res) => res.json([])));

  /**
   * The dine-in floor. Plan 2A deferred this route "until Plan 2B decides how open
   * sessions and unsettled orders reach the snapshot"; without it `useSpotMapData` got
   * `[]` and the spot map rendered ZERO spots, so a dine-in order could not be punched
   * on the hub at all (Critical #4).
   *
   * The response is `getActiveOrdersByTable`'s exact shape —
   * `{ tables, requireTableOccupancy, waitingCount, waitlist }`, `tables` a bare array
   * — because the SAME React code runs against the hub and the cloud. `useSpotMapData`
   * happens to tolerate either `{tables}` or a bare array, but that tolerance must not
   * be leaned on: a past defect on this branch returned `{tables:[]}` where the cloud
   * returns a bare array and broke a different consumer with
   * `tables.find is not a function`.
   *
   * `buildActiveByTable` folds this hub's own op-log over the snapshot, so a spot shows
   * its pre-outage running bill PLUS everything punched on the hub since.
   */
  router.get(`${RID}/orders/active-by-table`, ...withSnapshot((snap, _req, res) =>
    res.json(buildActiveByTable(snap, opLog ? opLog.all() : []))));

  /**
   * The running bill for one table — what a captain settles against.
   *
   * Until this existed the route hit the 503 catch-all, `SettleSheet` self-populated
   * with nothing, and a dine-in table could not be closed during an outage: the
   * captain saw no total at all. Counter and takeaway settles were never affected —
   * they pass their bill as a prop and never fetch.
   *
   * The money is the CLOUD'S OWN `computeSessionBill`, imported rather than
   * reimplemented — see sessionBillView.js for why that is the one place the hub is
   * allowed near a total.
   */
  router.get(`${RID}/tables/:tableId/bill`, ...withSnapshot((snap, req, res) => {
    const bill = buildSessionBill(snap, opLog ? opLog.all() : [], req.params.tableId);
    if (bill?.notFound) return res.status(404).json({ error: 'Table not found' });
    res.json(bill);
  }));

  /**
   * The Orders page.
   *
   * Two things it unlocks during an outage. Staff can see what has been punched — the
   * spot map shows only OPEN tables, so a settled counter sale is otherwise invisible
   * — and `KotReprintMenu` lives on this page, which is the only manual way to
   * re-print a kitchen ticket when an auto-print fails. On a hub that is the
   * difference between one lost ticket and a lost order.
   *
   * `{ orders, total }`, matching order.controller.js's list handler exactly. See
   * orderList.js for why the cloud's filters are answered uniformly rather than
   * half-implemented.
   */
  router.get(`${RID}/orders`, ...withSnapshot((snap, _req, res) =>
    res.json(buildOrderList(snap, opLog ? opLog.all() : []))));

  /**
   * Offers, so a deal can still be applied at the till during an outage.
   *
   * `{ offers }`, matching offer.controller.js's `listOffers` exactly — NOT a bare
   * array. `useSpotMapData` reads `oData?.offers` first, so a bare array would silently
   * hand it nothing.
   *
   * `activeOnly=true` is re-evaluated HERE rather than baked into the snapshot: a
   * snapshot synced at 9am cannot know whether a 16:00–18:00 happy hour is live at
   * 17:30, and during an outage there is nothing to re-sync from. Same rule the cloud
   * applies per request — see offerTiming.js for why that rule is copied rather than
   * imported.
   */
  router.get(`${RID}/offers`, ...withSnapshot((snap, req, res) => {
    const offers = Array.isArray(snap.offers) ? snap.offers : [];
    if (req.query.activeOnly !== 'true') return res.json({ offers });
    const now = new Date();
    res.json({ offers: offers.filter((o) => o.isActive !== false && isOfferLiveNow(o, now)) });
  }));

  /**
   * The reference this order will carry on every slip and every screen — "A-3".
   *
   * Returns `undefined`, not null, when no reference applies, so the stored envelope
   * keeps exactly the shape it had before (opLog's `pickEnvelope` skips undefined
   * keys). The envelope shape is frozen; this stamps a field that was always in it.
   *
   * Wrapped in a try/catch because it touches the filesystem and this process also
   * does every store's printing with no `uncaughtException` handler above it. A
   * registry that cannot be written must degrade to an unlabelled order — which is
   * exactly what shipped before this fix, so it is no worse — rather than refusing
   * the punch or taking the agent down mid-service.
   */
  const assignRef = (op) => {
    if (op?.opType !== 'create_order' || !deviceRegistry) return undefined;
    try {
      const day = businessToday(snapshot()?.restaurant);
      return deviceRegistry.nextRef(op.deviceId, day) ?? undefined;
    } catch {
      return undefined;
    }
  };

  /**
   * A device punches (or settles, cancels, ...) an order through the hub.
   *
   * The hub computes NOTHING here — no prices, no totals, no tax. The client that
   * built this op already applied every rule and put the finished result in
   * `payload`; this route only durably records it and hands it back to `opLog` for
   * a sequence number. A second implementation of billing on a counter PC is the
   * cost this whole design exists to avoid.
   *
   * `staffId`/`staffRole` are stamped from the SESSION, never from the request body
   * — a client must not be able to claim to be someone else. The cloud reads them
   * back PER-OP in dispatchOp (server/src/controllers/offline.controller.js) and
   * refuses an op that carries neither (server/src/controllers/hubReplay.controller.js)
   * rather than silently attributing every hub-origin write to the owner — see that
   * file's own comment for why a single owner actor for the whole batch was wrong.
   *
   * `ref` is likewise stamped HERE and the body's own `ref` is ignored (spec §6: "the
   * hub assigns the ref, not the device"). This is not defensiveness about a hostile
   * client — the honest client cannot produce one. `nextOfflineRef()` reads an
   * ORIGIN-SCOPED store, and on the hub origin that store is empty, so the body
   * arrives carrying `ref: null` and its repair path calls a cloud route no device can
   * reach during an outage. Without this the KDS printed "—" on every card and the KOT
   * printed no identifier at all (Critical #2 of the final review). See
   * deviceRegistry.js for how the letter is chosen and why it cannot collide with one
   * the cloud already issued.
   *
   * Only a `create_order` takes a reference: it is the identifier of a NEW order, and
   * spending one on a settle or a cancel would put holes in the day's numbering for no
   * one's benefit. A retry (same clientOpId, dropped response) reuses the reference
   * already stored rather than minting a second one, for the same reason.
   */
  router.post('/hub/ops', requireSession, requireWriteRole, (req, res) => {
    if (!opLog) return res.status(503).json({ error: 'The hub has no op-log yet' });
    const problem = validateOp(req.body);
    if (problem) return res.status(400).json({ error: problem });
    const already = opLog.get(req.body.clientOpId);
    const entry = opLog.append({
      ...req.body,
      ref: already ? already.ref : assignRef(req.body),
      staffId: req.hubUser.id,
      staffRole: req.hubUser.role,
    });
    // Fan out AFTER the append, never before: a power cut between the two would
    // otherwise leave a screen cooking something no till will ever bill for.
    //
    // Also fires on a DUPLICATE append (the same clientOpId posted twice — a
    // retried request after a dropped response, say): `entry` is the FIRST
    // stored record either way, so this re-broadcasts `order:new`/`order:updated`
    // with the same `_id` a screen has already rendered. Left as-is deliberately:
    // the client's merge (mergeOps, keyed on `_id`/`clientOpId`) is told to be
    // idempotent, so a duplicate event is a no-op re-render, not a double order.
    emit(entry);
    res.json({ seq: entry.seq, ref: entry.ref, clientOpId: entry.clientOpId });
  });

  /** Catch-up: everything a device has not already seen. A read, so no write role required. */
  router.get('/hub/ops', requireSession, (req, res) => {
    if (!opLog) return res.status(503).json({ error: 'The hub has no op-log yet' });
    res.json({ ops: opLog.since(req.query.since) });
  });

  /**
   * Any device on the LAN can hand this counter PC bytes to print, not just the
   * machine the agent itself runs on. The 127.0.0.1 fix (localAgent.js on the
   * client) only ever rescued that one machine — an HTTPS page cannot call a LAN
   * address as mixed content, so a tablet could never reach it. On the hub the
   * page IS this origin, so a captain's tablet can hand it bytes directly and the
   * kitchen gets its ticket even though the tablet has no printer of its own.
   *
   * 502, not 500, on a printer failure: the request itself was valid — a jammed or
   * disconnected printer must not read as a bug in the hub, and must not take the
   * hub down with it.
   */
  router.post('/hub/print', requireSession, requireWriteRole, async (req, res) => {
    const { printerKey, escposBytes, type } = req.body || {};
    if (!printerKey || typeof printerKey !== 'string') {
      return res.status(400).json({ error: 'printerKey is required' });
    }
    if (!escposBytes || typeof escposBytes !== 'string') {
      return res.status(400).json({ error: 'escposBytes is required' });
    }
    let bytes;
    try {
      bytes = Buffer.from(escposBytes, 'base64');
    } catch {
      return res.status(400).json({ error: 'escposBytes must be base64' });
    }
    try {
      const outcome = await routeAndPrint({ printerKey, escposBytes: bytes, type });
      res.json({ ok: true, printerKey: outcome.printerKey, rerouted: outcome.rerouted });
    } catch (err) {
      res.status(502).json({ error: String(err?.message || err) });
    }
  });

  return router;
}
