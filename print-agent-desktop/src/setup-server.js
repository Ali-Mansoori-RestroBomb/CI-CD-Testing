import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { detectWindowsPrinters, scanLanPrinters, discoverBluetoothPrinters, testPrint } from './printer.js';
import { routeAndPrint } from './printerRouter.js';
import { writeConfig, readConfig, setPrinter, removePrinter, readConfigWithPrinters } from './config.js';
import { validateToken } from './agent.js';
import { getAgentId } from './agentId.js';

const _require = createRequire(import.meta.url);
const pkg = _require('../package.json');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SETUP_PORT = Number(process.env.RESTROBOMB_SETUP_PORT) || 19100;

let server = null;

export function startSetupServer(onComplete) {
  const app = express();
  app.use(express.json());

  const uiDir = path.join(__dirname, '..', 'setup-ui');
  app.use(express.static(uiDir));

  app.get('/', (req, res) => {
    res.sendFile(path.join(uiDir, 'index.html'));
  });

  /**
   * Print for a dashboard on THIS machine while the cloud is unreachable.
   *
   * The normal path is a server-side queue, so an outage silences an agent-mode
   * outlet completely: the agent is still running and still holds the LAN
   * printers, but nothing can reach it. This lets the till's own browser hand
   * the bytes over directly.
   *
   * Only the RestroBomb dashboard origins are allowed. Without that check any
   * page the user happens to open could drive the restaurant's printers, and
   * this port answers to every process on the machine. `Allow-Private-Network`
   * is what lets Chrome's Private Network Access preflight through at all.
   */
  const ALLOWED_ORIGINS = new Set([
    'https://app.restrobomb.com',
    'https://restrobomb.com',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);
  const allowBrowser = (req, res) => {
    const origin = req.headers.origin;
    if (!origin || !ALLOWED_ORIGINS.has(origin)) return false;
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Access-Control-Allow-Private-Network', 'true');
    return true;
  };

  app.options('/api/print', (req, res) => {
    if (!allowBrowser(req, res)) return res.status(403).end();
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.status(204).end();
  });

  // Own parser: a bill carrying a rasterised logo outgrows the default 100kb.
  app.post('/api/print', express.json({ limit: '2mb' }), async (req, res) => {
    if (!allowBrowser(req, res)) return res.status(403).json({ ok: false, error: 'origin not allowed' });
    const { printerKey, type, escposBase64 } = req.body || {};
    if (!escposBase64) return res.status(400).json({ ok: false, error: 'escposBase64 required' });
    try {
      const escposBytes = Buffer.from(escposBase64, 'base64');
      await routeAndPrint({ printerKey: printerKey || 'bill', escposBytes, type });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err?.message || err) });
    }
  });

  app.get('/api/printers', async (req, res) => {
    try {
      const printers = await detectWindowsPrinters();
      res.json({ printers });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/test-print', async (req, res) => {
    const { type, name, ip, port } = req.body;
    try {
      await testPrint({ type, name, ip, port: port || 9100 });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/save', async (req, res) => {
    const { serverUrl, agentToken, printer } = req.body;

    if (!agentToken) {
      return res.status(400).json({ error: 'Agent token is required' });
    }
    if (!printer || !printer.type || (!printer.name && !printer.ip)) {
      return res.status(400).json({ error: 'Select a printer' });
    }

    const url = serverUrl || readConfig().serverUrl;

    const valid = await validateToken(url, agentToken);
    if (!valid) {
      return res.status(400).json({ error: 'Could not connect with this token. Check that the token is correct and the server is reachable.' });
    }

    writeConfig({ serverUrl: url, agentToken, printer });
    res.json({ success: true });

    setTimeout(() => {
      stopSetupServer();
      if (onComplete) onComplete();
    }, 500);
  });

  /* ── Setup wizard: discover / assign / test / config ──────────── */

  app.get('/api/setup/discover', async (req, res) => {
    try {
      const [windows, lan, bluetooth] = await Promise.all([
        Promise.resolve(detectWindowsPrinters()),
        scanLanPrinters().catch(() => []),
        discoverBluetoothPrinters({ scanSeconds: 6 }).catch(() => []),
      ]);
      res.json({ windows, lan, bluetooth });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/setup/assign', (req, res) => {
    try {
      const { printerKey, transport, name, deviceId, ip, port } = req.body || {};
      if (!printerKey || !transport) return res.status(400).json({ error: 'printerKey + transport required' });
      const printerConfig = { transport };
      if (transport === 'bluetooth') printerConfig.deviceId = deviceId;
      if (transport === 'usb' || transport === 'windows') printerConfig.name = name;
      if (transport === 'lan') { printerConfig.ip = ip; printerConfig.port = port || 9100; }
      setPrinter(printerKey, printerConfig);
      res.json({ ok: true, printers: readConfigWithPrinters().printers });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/setup/assign/:printerKey', (req, res) => {
    removePrinter(req.params.printerKey);
    res.json({ ok: true, printers: readConfigWithPrinters().printers });
  });

  app.post('/api/setup/test', async (req, res) => {
    try {
      const { printerKey } = req.body || {};
      if (!printerKey) return res.status(400).json({ error: 'printerKey required' });
      await testPrint(printerKey);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /**
   * Every printer this restaurant has, for the assign screen.
   *
   * The keys are derived from kitchen-station NAMES in the dashboard, which this
   * machine cannot see — so we ask the server, authenticated with the agentToken
   * pairing already gave us. Before this the wizard could only offer the two keys
   * hardcoded in its HTML, which made a multi-station kitchen unconfigurable.
   *
   * Never fails the request. An agent that has not paired yet, a server that is
   * down, a token that was revoked — all still get the two built-in printers so
   * the operator can finish a basic setup and fix the pairing afterwards.
   *
   * `assigned` (from the cloud) and `configured` (local) are deliberately separate:
   * the first says the dashboard routes this key here, the second says this machine
   * knows which printer that is. Either can be true without the other and the fix
   * differs, so the screen has to be able to tell them apart.
   */
  app.get('/api/setup/roles', async (req, res) => {
    const config = readConfigWithPrinters();
    const local = config.printers || {};
    const BUILT_IN = [
      { key: 'bill', label: 'Counter / bill', hint: 'Customer receipts and invoices', assigned: false },
      { key: 'kot', label: 'Main kitchen KOT', hint: 'Anything not routed to a station', assigned: false },
    ];

    /** Attach what this machine knows to whatever list we ended up with. */
    const decorate = (printers, extra) => {
      const out = printers.map((p) => ({
        ...p,
        configured: !!local[p.key],
        local: local[p.key] || null,
      }));
      // A local key with no matching role — usually a station that was renamed,
      // orphaning its printer. It still holds a working printer, so it stays
      // visible rather than silently disappearing from the screen.
      for (const key of Object.keys(local)) {
        if (!out.some((p) => p.key === key)) {
          out.push({
            key, label: key, hint: 'Not a printer this restaurant has any more',
            assigned: false, configured: true, local: local[key], orphaned: true,
          });
        }
      }
      return { printers: out, ...extra };
    };

    const url = String(config.serverUrl || '').replace(/\/$/, '');
    if (!config.agentToken || !url) {
      return res.json(decorate(BUILT_IN, { offline: true, reason: 'not_paired' }));
    }

    try {
      const upstream = await fetch(`${url}/api/v1/print-agent/assignments`, {
        headers: { authorization: `Bearer ${config.agentToken}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) {
        return res.json(decorate(BUILT_IN, { offline: true, reason: `http_${upstream.status}` }));
      }
      const body = await upstream.json();
      if (!Array.isArray(body?.printers) || !body.printers.length) {
        return res.json(decorate(BUILT_IN, { offline: true, reason: 'empty_response' }));
      }
      return res.json(decorate(body.printers, {
        restaurantName: body.restaurantName || null,
        deviceLabel: body.deviceLabel || null,
      }));
    } catch (err) {
      console.warn('[setup] could not fetch printer roles:', err.message);
      return res.json(decorate(BUILT_IN, { offline: true, reason: 'unreachable' }));
    }
  });

  app.get('/api/setup/config', (req, res) => {
    const config = readConfigWithPrinters();
    res.json({
      agentToken: config.agentToken ? '***' : null,
      serverUrl: config.serverUrl,
      printers: config.printers,
    });
  });

  app.get('/api/status', (req, res) => {
    const config = readConfig();
    res.json({
      configured: !!config.agentToken,
      serverUrl: config.serverUrl,
      printer: config.printer,
    });
  });

  /**
   * Lightweight token-only save used by the Advanced collapsible in step-pair.
   * Validates the token against the server but does NOT require a printer config
   * and does NOT stop the wizard server — the user continues to the discover step.
   */
  app.post('/api/save-token', async (req, res) => {
    const { serverUrl, agentToken } = req.body || {};
    if (!agentToken) return res.status(400).json({ error: 'agentToken required' });
    const url = String(serverUrl || '').replace(/\/$/, '') || readConfig().serverUrl;
    const valid = await validateToken(url, agentToken);
    if (!valid) {
      return res.status(400).json({ error: 'Could not connect with this token. Check that the token is correct and the server is reachable.' });
    }
    writeConfig({ serverUrl: url, agentToken });
    res.json({ ok: true });
  });

  app.post('/api/finish', (req, res) => {
    // Wizard signaled completion. Tear down the wizard server + launch the
    // real agent so it picks up the freshly-written token + printers config.
    res.json({ ok: true });
    setTimeout(() => {
      stopSetupServer();
      if (onComplete) onComplete();
    }, 500);
  });

  app.post('/api/claim-pairing-code', async (req, res) => {
    const rawCode = String(req.body?.code || '').replace(/[-\s]/g, '').toUpperCase();
    const serverUrl = String(req.body?.serverUrl || '').replace(/\/$/, '');
    if (!rawCode || !serverUrl) {
      return res.status(400).json({ error: 'code and serverUrl required' });
    }
    const agentId = getAgentId();
    const platform = 'windows';
    const appVersion = pkg.version;

    const claimUrl = `${serverUrl}/api/v1/print-agent/pair/claim`;
    console.log(`[setup] claiming pairing code at ${claimUrl} (agentId=${agentId}, codeLen=${rawCode.length})`);

    try {
      const claimRes = await fetch(claimUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: rawCode, agentId, platform, appVersion }),
      });
      const rawText = await claimRes.text();
      let body = {};
      try { body = JSON.parse(rawText); } catch { /* non-json */ }

      console.log(`[setup] claim response: status=${claimRes.status} body=${rawText.slice(0, 300)}`);

      if (!claimRes.ok) {
        return res.status(claimRes.status).json({ error: body?.error || `claim_failed_${claimRes.status}`, detail: rawText.slice(0, 300) });
      }
      if (!body?.token) {
        return res.status(502).json({ error: 'no_token_in_response', detail: rawText.slice(0, 300) });
      }
      // Trust the URL the operator typed/scanned (`serverUrl` from the wizard
      // request) over `body.serverUrl` from the response. If the cloud's
      // PUBLIC_API_BASE_URL env var is misconfigured the response will carry
      // the wrong host and the agent will fail to socket-connect afterward.
      writeConfig({
        agentToken: body.token,
        serverUrl,
      });
      res.json({ ok: true });
    } catch (err) {
      console.error(`[setup] claim fetch threw: ${err?.code || ''} ${err?.message || err}`);
      res.status(502).json({ error: err.message || 'fetch_failed', code: err?.code || null });
    }
  });

  server = app.listen(SETUP_PORT, '127.0.0.1', () => {
    console.log(`[setup] Wizard running at http://localhost:${SETUP_PORT}`);
    if (onComplete) onComplete();
  });

  return server;
}

export function stopSetupServer() {
  if (server) {
    server.close();
    server = null;
    console.log('[setup] Wizard server stopped');
  }
}
