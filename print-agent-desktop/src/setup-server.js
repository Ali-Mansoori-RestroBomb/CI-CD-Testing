import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { detectPrinters, testPrint } from './printer.js';
import { writeConfig, readConfig } from './config.js';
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
