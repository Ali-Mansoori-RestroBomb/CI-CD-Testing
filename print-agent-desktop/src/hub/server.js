// print-agent-desktop/src/hub/server.js
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { readLocalVersion } from '../bundleStore.js';
import { createHubApi } from './api.js';
import { createAuth } from './auth.js';
import { createLoginLimiter } from './loginLimiter.js';
import { readSnapshot } from './snapshotStore.js';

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
}) {
  const app = express();
  const filesRoot = path.resolve(bundleDir, 'files');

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
  const hubAuth = auth || createAuth({ snapshotDir: snapshotDir || bundleDir });
  const hubLoginLimiter = loginLimiter || createLoginLimiter();
  app.use('/api/v1', createHubApi({ snapshotDir: snapshotDir || bundleDir, auth: hubAuth, loginLimiter: hubLoginLimiter }));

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

  const server = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, () => resolve(s));
    s.on('error', reject);
  });

  // Nothing else ever calls auth.sweep() or loginLimiter.sweep() — without this, a
  // long outage grows either map without bound. unref() so this timer never keeps
  // the process alive on its own; close() below clears it outright so a stopped
  // hub leaves no timer behind at all.
  const sweepTimer = setInterval(() => { hubAuth.sweep(); hubLoginLimiter.sweep(); }, sweepIntervalMs);
  sweepTimer.unref?.();

  return {
    port: server.address().port,
    close: () => new Promise((resolve) => {
      clearInterval(sweepTimer);
      server.close(resolve);
    }),
  };
}
