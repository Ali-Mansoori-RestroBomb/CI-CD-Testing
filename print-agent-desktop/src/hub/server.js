// print-agent-desktop/src/hub/server.js
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Server as SocketIOServer } from 'socket.io';
import { readLocalVersion } from '../bundleStore.js';
import { createHubApi, HUB_COOKIE } from './api.js';
import { createAuth } from './auth.js';
import { createLoginLimiter } from './loginLimiter.js';
import { readSnapshot } from './snapshotStore.js';
import { createOpLog } from './opLog.js';
import { createDeviceRegistry } from './deviceRegistry.js';
import { opToOrder } from './ops.js';

/**
 * Parse one cookie out of a raw `Cookie:` header string. The socket handshake carries
 * its headers on `socket.handshake.headers`, not on an Express `req`, so api.js's own
 * `readCookie` (which expects the latter) cannot be reused as-is — this is the same
 * first-wins scan over `name=value` pairs, applied to a plain string instead.
 */
function readCookieHeader(raw, name) {
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) {
      try { return decodeURIComponent(v.join('=')); } catch { return null; }
    }
  }
  return null;
}

/** One message for every "no complete bundle on disk" response, wherever it's sent from. */
const NOT_READY_MSG = 'Hub not ready — the dashboard has not been downloaded yet.';

/** How often to drop expired sessions / expired login-limiter windows. A long
 *  outage must not grow either map without bound. */
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * The hub's page and API server, on 0.0.0.0 so tablets on the shop LAN can reach it.
 *
 * It serves the PAGE, not just an API, and that is the whole design. An HTTPS page is
 * blocked from calling http://192.168.x.x as mixed content, so a device cannot simply
 * re-point its API calls at the LAN — it has to NAVIGATE here. Once it has, everything
 * it asks for is same-origin and the browser stops objecting.
 */
export async function startHubServer({
  port = 7180, bundleDir, info = () => ({}), host = '0.0.0.0',
  snapshotDir, auth, loginLimiter, sweepIntervalMs = SWEEP_INTERVAL_MS,
  // Injectable for tests (Task 6) — production omits this and createHubApi's own
  // default (the real printerRouter.routeAndPrint) takes over.
  routeAndPrintImpl,
}) {
  const app = express();
  const filesRoot = path.resolve(bundleDir, 'files');

  // The shift's durable op-log (Task 2). One instance for the whole process: the
  // HTTP routes below append to it and the socket fan-out reads the same in-memory
  // state, and Task 7's drain (wired in lifecycle.js) is handed this exact instance
  // too — never a second one pointed at the same file, which would only agree with
  // the first after both happened to reload from disk.
  const opLog = createOpLog({ dir: snapshotDir || bundleDir });

  // The hub's own record of which device is which till (Critical #2). Seeded LAZILY
  // from the current snapshot's `offlineDevices` — read on each assignment rather than
  // captured once — so a snapshot that refreshes mid-shift is respected and a letter
  // this hub issues can never collide with one the cloud has already printed on a slip.
  const deviceRegistry = createDeviceRegistry({
    dir: snapshotDir || bundleDir,
    snapshotDevices: () => readSnapshot(snapshotDir || bundleDir)?.offlineDevices || [],
  });

  const hubAuth = auth || createAuth({ snapshotDir: snapshotDir || bundleDir });
  const hubLoginLimiter = loginLimiter || createLoginLimiter();

  // `http.createServer(app)` rather than `app.listen(...)`, so Socket.IO can attach
  // to the SAME server the dashboard and API are served from — one port for a tablet
  // to reach, same-origin, no separate socket URL for the client to be told about.
  // Express's own request handling reads the app's routing table at request time, so
  // everything still to be `app.use()`d below applies exactly as if this were still
  // `app.listen`.
  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    // Same-origin in every real deployment (the page IS this server), so a
    // permissive CORS setting here costs nothing — the auth middleware below is
    // the actual gate, not this.
    cors: { origin: true, credentials: true },
  });

  // A socket is authenticated the SAME way an HTTP request is: the session cookie
  // `requireSession` in api.js already checks. `socket.handshake.headers.cookie`
  // carries whatever the client sent on the handshake request — a browser tab
  // includes it automatically (same-origin, HttpOnly cookie), same as any fetch.
  io.use((socket, next) => {
    const token = readCookieHeader(socket.handshake.headers?.cookie, HUB_COOKIE);
    const session = hubAuth.verify(token);
    if (!session) return next(new Error('unauthorized'));
    socket.data.hubUser = session.user;
    next();
  });

  /**
   * Fan out a durably-appended op to every connected screen. Called by the
   * `/hub/ops` route in api.js AFTER `opLog.append()` succeeds — never before, or a
   * power cut between the two would leave a screen cooking something no till will
   * ever bill for.
   *
   * `create_order` announces a genuinely new order (`order:new`); every other op
   * type this hub accepts (settle, cancel, bill_done, transfer_session) changes an
   * order a screen already has (`order:updated`). The hub computes nothing to build
   * the payload — `opToOrder` only wraps what the client already finished pricing.
   */
  const emit = (entry) => {
    const event = entry.opType === 'create_order' ? 'order:new' : 'order:updated';
    // The snapshot's menu goes with it: the punch payload carries no dish names (the
    // cloud stamps those at save time, and there is no cloud), so without this every
    // KDS card read `×2 ` and every KOT printed `2 x `. Read fresh rather than
    // captured, so a menu that syncs mid-shift is used for the next ticket.
    io.emit(event, opToOrder(entry, readSnapshot(snapshotDir || bundleDir)?.menuItems));
  };

  /**
   * Announce a drain's temp→real id mapping (Task 7's drainOpLog) to every
   * connected screen — a DISTINCT event from `emit` above: a drain result is
   * `{ clientOpId, serverId, orderNumber, status }`, not a full order, so running
   * it through `opToOrder` would build a nonsense object. A screen that showed
   * the local ref "A-3" for an order can listen for this to switch to the real
   * "ORD-0042" once the hub reaches the cloud, without needing to re-fetch or lose
   * its place. Exposed on the returned handle (below) so lifecycle.js's refresh
   * cycle can hand it to drainOpLog as its `emit` option.
   */
  const emitSynced = (result) => {
    io.emit('order:synced', result);
  };

  const describeHub = () => {
    const snap = readSnapshot(snapshotDir || bundleDir);
    return {
      ...info(),
      bundleVersion: readLocalVersion(bundleDir),
      snapshotVersion: snap?.version || null,
      snapshotAt: snap?.generatedAt || null,
      hub: true,
    };
  };

  // Readable as an API too, but the page marker below is what the client actually
  // uses. Deliberately before the static handler so a bundle can never shadow it.
  app.get('/__hub', (_req, res) => res.json(describeHub()));

  /**
   * Stamp the served index.html with a SYNCHRONOUS marker.
   *
   * The client computes its API base URL when its axios module first loads, which
   * happens during the import graph — before any promise could resolve. So the hub
   * cannot be discovered by probing: anything async is already too late. Since the hub
   * is the thing serving the page, it simply says so in the page.
   */
  const sendIndex = (res) => {
    const index = path.join(filesRoot, 'index.html');
    if (!fs.existsSync(index)) return res.status(503).type('text/plain').send(NOT_READY_MSG);
    const marker = `<script>window.__RB_HUB__=${JSON.stringify(describeHub()).replace(/</g, '\\u003c')};</script>`;
    const raw = fs.readFileSync(index, 'utf8');
    // Inject immediately after the opening <head> tag — the FIRST thing in <head>,
    // not the last. Landing just before </head> would put the marker after whatever
    // the bundle already put in its head (its module script included), which only
    // happens to be safe because module scripts are deferred; a classic, synchronous
    // script in that same head would run before the marker did. Being first sidesteps
    // that entirely, regardless of what kind of scripts the bundle ships. Falls back
    // to right after the opening <html> tag (or, failing that, prepending outright)
    // for a bundle whose index.html has no <head> at all.
    const html = /<head[^>]*>/i.test(raw)
      ? raw.replace(/<head[^>]*>/i, (m) => `${m}${marker}`)
      : /<html[^>]*>/i.test(raw)
        ? raw.replace(/<html[^>]*>/i, (m) => `${m}${marker}`)
        : `${marker}${raw}`;
    res.type('text/html').send(html);
  };

  app.use((req, res, next) => {
    if (!readLocalVersion(bundleDir)) {
      return res.status(503).type('text/plain').send(NOT_READY_MSG);
    }
    next();
  });

  // index.html always goes through sendIndex so it carries the marker — express.static
  // would otherwise serve the unstamped file verbatim for "/" AND for the literal path
  // "/index.html" (e.g. a bookmark). Both routes must be named explicitly: express.static
  // is mounted below and would win on the exact filename before the SPA fallback ever
  // saw it, since that fallback runs last.
  app.get('/', (_req, res) => sendIndex(res));
  app.get('/index.html', (_req, res) => sendIndex(res));
  app.use(express.static(filesRoot, { index: false, fallthrough: true }));

  // Real endpoints first; the 503 below is the answer for everything still unbuilt.
  app.use('/api/v1', createHubApi({
    snapshotDir: snapshotDir || bundleDir, auth: hubAuth, loginLimiter: hubLoginLimiter, opLog,
    deviceRegistry, emit, routeAndPrint: routeAndPrintImpl,
  }));

  // Any /api/v1/* path this hub does not implement gets an honest, machine-readable
  // 503 — never the SPA shell. Ahead of the SPA fallback below on purpose: that
  // fallback treats any extensionless path as a client route, and every API path is
  // extensionless, so without this an unimplemented endpoint (including one this hub
  // will never build, like a mistyped /api/v1/hub/ops) would silently 200 with HTML
  // on every method — GET and POST alike. That is worse than a 404: it makes the
  // client's whole offline layer think every request "succeeded", so neither the
  // cache-on-network-error path nor the outbox-queue-on-network-error path ever
  // fires, and restoreSession reads no user out of an HTML body and logs the device
  // out. 503, not 404, because it distinguishes "this hub doesn't do that (yet)"
  // from "no such route anywhere" — the hub is a real, if partial, implementation of
  // this API, not a 404 generator.
  app.use('/api/v1', (req, res) => {
    res.status(503).json({ error: `This hub does not serve ${req.method} ${req.originalUrl}` });
  });

  // SPA fallback for client routes only. Any request path that carries a file
  // extension is treated as an asset request — if express.static didn't already find
  // it, that's a 404, never the SPA fallback. A missing .js must 404 rather than
  // receive index.html, or the browser reports a syntax error inside the bundle — a
  // miserable thing to debug standing at a counter mid-outage. This is deliberately
  // an inverted rule rather than an allowlist of extensions: the real bundle ships
  // file types (.csv, .mp3, ...) an allowlist would miss and keeps growing, while
  // client-side routes (e.g. /spot-map) never carry an extension at all.
  app.use((req, res) => {
    if (path.extname(req.path)) {
      return res.status(404).type('text/plain').send('not found');
    }
    sendIndex(res);
  });

  // Error-handling middleware, last in the stack (Express finds it by signature —
  // four args — not position, but "last" is the standard place so it always sits
  // after everything that could throw or call next(err)). Without this, an error
  // anywhere upstream — a cookie's decodeURIComponent choking on malformed percent-
  // encoding, express.json() choking on a malformed body — falls through to
  // Express's own default handler, which answers with a text/html 500 carrying a
  // full stack trace, local file paths included. This is a server bound to the shop
  // LAN; it must never hand that out to whoever can reach it, session or not.
  app.use((err, req, res, _next) => {
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
    res.status(status).json({ error: 'Bad request' });
  });

  await new Promise((resolve, reject) => {
    server.listen(port, host, () => resolve());
    server.on('error', reject);
  });

  // Nothing else ever calls auth.sweep() or loginLimiter.sweep() — without this, a
  // long outage grows either map without bound. unref() so this timer never keeps
  // the process alive on its own; close() below clears it outright so a stopped
  // hub leaves no timer behind at all.
  const sweepTimer = setInterval(() => { hubAuth.sweep(); hubLoginLimiter.sweep(); }, sweepIntervalMs);
  sweepTimer.unref?.();

  return {
    port: server.address().port,
    // Task 7's drain (wired in lifecycle.js) is handed this exact opLog instance
    // rather than opening a second one against the same file — see the comment
    // where it's created above.
    opLog,
    // Same call: lifecycle.js passes this as drainOpLog's `emit` option, so a
    // drain's temp→real id mapping reaches every connected screen.
    emitSynced,
    close: () => new Promise((resolve) => {
      clearInterval(sweepTimer);
      // Release the op-log's held descriptor (opLog.js keeps one open so every
      // append can fsync without reopening). Not a flush — every record is already
      // on the platter — just tidiness, so a re-entrant launchAgent() does not leak
      // a descriptor per settings save. A later append reopens on its own.
      try { opLog.close(); } catch { /* nothing to salvage from a close */ }
      // io.close() also closes the underlying http.Server it was attached to (it
      // was handed one, not asked to create its own) — see socket.io's Server#close.
      // Closing only `server` here would leave every connected socket dangling.
      io.close(() => resolve());
    }),
  };
}
