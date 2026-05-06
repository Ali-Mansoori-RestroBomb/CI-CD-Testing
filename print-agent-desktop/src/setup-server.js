import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { detectWindowsPrinters, scanLanPrinters, discoverBluetoothPrinters, testPrint } from './printer.js';
import { writeConfig, readConfig, setPrinter, removePrinter, readConfigWithPrinters } from './config.js';
import { validateToken } from './agent.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let server = null;

export function startSetupServer(onComplete) {
  const app = express();
  app.use(express.json());

  const uiDir = path.join(__dirname, '..', 'setup-ui');
  app.use(express.static(uiDir));

  app.get('/', (req, res) => {
    res.sendFile(path.join(uiDir, 'index.html'));
  });

  app.get('/api/printers', async (req, res) => {
    try {
      const printers = await detectPrinters();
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

  server = app.listen(19100, '127.0.0.1', () => {
    console.log('[setup] Wizard running at http://localhost:19100');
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
