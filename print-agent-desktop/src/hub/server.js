// print-agent-desktop/src/hub/server.js
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { readLocalVersion } from '../bundleStore.js';

/** Files the browser must get byte-for-byte, never an SPA fallback. */
const ASSET_EXT = new Set(['.js', '.mjs', '.css', '.json', '.png', '.jpg', '.jpeg', '.svg',
  '.ico', '.woff', '.woff2', '.webmanifest', '.map', '.txt']);

/**
 * The hub's page and API server, on 0.0.0.0 so tablets on the shop LAN can reach it.
 *
 * It serves the PAGE, not just an API, and that is the whole design. An HTTPS page is
 * blocked from calling http://192.168.x.x as mixed content, so a device cannot simply
 * re-point its API calls at the LAN — it has to NAVIGATE here. Once it has, everything
 * it asks for is same-origin and the browser stops objecting.
 */
export async function startHubServer({ port = 7180, bundleDir, info = () => ({}), host = '0.0.0.0' }) {
  const app = express();
  const filesRoot = path.resolve(bundleDir, 'files');

  const describeHub = () => ({ ...info(), bundleVersion: readLocalVersion(bundleDir), hub: true });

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
    if (!fs.existsSync(index)) return res.status(503).type('text/plain').send('Hub not ready');
    const marker = `<script>window.__RB_HUB__=${JSON.stringify(describeHub()).replace(/</g, '\\u003c')};</script>`;
    const raw = fs.readFileSync(index, 'utf8');
    // Prefer injecting before </head> — earliest safe point in a normal document. Fall
    // back to right after the opening <html> tag (or, failing that, prepending outright)
    // for a bundle whose index.html has no <head> at all — the marker still has to land
    // before any other script tag runs, wherever the document actually puts one.
    const html = raw.includes('</head>')
      ? raw.replace('</head>', `${marker}</head>`)
      : /<html[^>]*>/i.test(raw)
        ? raw.replace(/<html[^>]*>/i, (m) => `${m}${marker}`)
        : `${marker}${raw}`;
    res.type('text/html').send(html);
  };

  app.use((req, res, next) => {
    if (!readLocalVersion(bundleDir)) {
      return res.status(503).type('text/plain').send('Hub not ready — the dashboard has not been downloaded yet.');
    }
    next();
  });

  // index.html always goes through sendIndex so it carries the marker — express.static
  // would otherwise serve the unstamped file for "/".
  app.get('/', (_req, res) => sendIndex(res));
  app.use(express.static(filesRoot, { index: false, fallthrough: true }));

  // SPA fallback for client routes only. A missing .js must 404 rather than receive
  // index.html, or the browser reports a syntax error inside the bundle — a miserable
  // thing to debug standing at a counter mid-outage.
  app.use((req, res) => {
    if (ASSET_EXT.has(path.extname(req.path).toLowerCase())) {
      return res.status(404).type('text/plain').send('not found');
    }
    sendIndex(res);
  });

  const server = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, () => resolve(s));
    s.on('error', reject);
  });

  return {
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
