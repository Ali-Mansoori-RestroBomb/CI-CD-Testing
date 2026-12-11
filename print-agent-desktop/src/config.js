import fs from 'fs';
import path from 'path';
import os from 'os';

const APP_DIR = process.env.RESTROBOMB_AGENT_DIR_OVERRIDE || path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'RestroBomb Print Agent'
);
const CONFIG_PATH = path.join(APP_DIR, 'config.json');

const DEFAULT_CONFIG = {
  serverUrl: process.env.RESTROBOMB_SERVER_URL || process.env.RESTROBOMB_DEFAULT_SERVER_URL || 'https://app.restrobomb.com',
  agentToken: '',
  printer: {
    type: 'windows',
    name: '',
    ip: '',
    port: 9100,
  },
  /**
   * Whether this machine acts as the shop's offline hub. The CLOUD decides — the
   * agent caches the last answer here so it can still take the role after a power
   * cut, when nothing can be asked.
   */
  hub: { enabled: false, port: 7180, bundleVersion: null },
};

const LEGACY_PRINTER_TYPE_MAP = {
  windows: 'usb',
  usb: 'usb',
  bluetooth: 'bluetooth',
  ble: 'bluetooth',
  lan: 'lan',
};

export function ensureAppDir() {
  if (!fs.existsSync(APP_DIR)) {
    fs.mkdirSync(APP_DIR, { recursive: true });
  }
}

export function configExists() {
  if (!fs.existsSync(CONFIG_PATH)) return false;
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    return !!cfg.agentToken;
  } catch {
    return false;
  }
}

/**
 * One base URL, with no trailing slash, for every caller.
 *
 * `serverUrl` is joined with paths that already begin with '/' in at least five places
 * (the socket, the bundle sync, the snapshot sync, the drain, the ops post). A stored
 * "https://host/" turns each of those into "https://host//api/v1/...", which this API
 * answers 404 — and callers that report a 404 as "cannot reach the server" then send
 * everyone hunting for a network fault that does not exist.
 *
 * It cost a live restaurant a day: on 2026-09-04 Jalaram's hub logged "Bundle not
 * refreshed: unreachable (holding nothing)" on every cycle while the very same host
 * answered the snapshot fetch seconds later — because syncSnapshot stripped the slash
 * and syncBundle did not. The hub had never once downloaded the dashboard, so an
 * outage would have left every tablet with no page to load.
 *
 * Normalising HERE, once, is what makes that class of bug impossible rather than
 * fixed-one-call-site-at-a-time. The strips inside bundleStore/snapshotStore stay as
 * defence in depth for callers that pass a URL in directly (tests do).
 */
export function normalizeServerUrl(url) {
  const s = String(url ?? '').trim();
  return s.replace(/\/+$/, '');
}

export function readConfig() {
  ensureAppDir();
  if (!fs.existsSync(CONFIG_PATH)) return { ...DEFAULT_CONFIG };
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
    const cfg = { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    cfg.serverUrl = normalizeServerUrl(cfg.serverUrl) || DEFAULT_CONFIG.serverUrl;
    return cfg;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeConfig(updates) {
  ensureAppDir();
  const current = readConfig();
  const merged = { ...current, ...updates };
  if (updates.printer) {
    merged.printer = { ...current.printer, ...updates.printer };
  }
  // Also on the way IN, so the file on disk is clean for anything that reads it
  // without going through readConfig — the pairing response and the setup form both
  // hand us whatever the server or a human typed, trailing slash included.
  if (merged.serverUrl != null) {
    merged.serverUrl = normalizeServerUrl(merged.serverUrl) || DEFAULT_CONFIG.serverUrl;
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf-8');
  return merged;
}

export function getConfigPath() {
  return CONFIG_PATH;
}

export function getAppDir() {
  return APP_DIR;
}

export function readConfigWithPrinters() {
  const config = readConfig();
  const printers = config.printers || {};

  // Migration: if legacy `config.printer` was explicitly saved to disk AND the new
  // `printers` map is empty, synthesize a `bill` entry from the legacy fields.
  // We check the raw file to distinguish a saved `printer` field from the DEFAULT_CONFIG
  // fallback (which would also have type:'windows' but was never user-configured).
  if (Object.keys(printers).length === 0) {
    let rawPrinter = null;
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
        if (raw.printer && raw.printer.type) rawPrinter = raw.printer;
      }
    } catch {
      // ignore — no migration on parse error
    }

    if (rawPrinter) {
      const transport = LEGACY_PRINTER_TYPE_MAP[String(rawPrinter.type).toLowerCase()];
      if (transport) {
        const entry = { transport };
        if (transport === 'usb' && rawPrinter.name) entry.name = rawPrinter.name;
        if (transport === 'lan') {
          if (rawPrinter.ip) entry.ip = rawPrinter.ip;
          if (rawPrinter.port) entry.port = Number(rawPrinter.port) || 9100;
        }
        if (transport === 'bluetooth' && rawPrinter.deviceId) entry.deviceId = rawPrinter.deviceId;
        printers.bill = entry;
        // Persist the migration so later launches skip this path.
        writeConfig({ printers });
      }
    }
  }

  return { ...config, printers };
}

export function setPrinter(printerKey, printerConfig) {
  // Use readConfigWithPrinters so any pending legacy-config.printer migration
  // runs first (otherwise this writeConfig would orphan the legacy field).
  const config = readConfigWithPrinters();
  config.printers = config.printers || {};
  config.printers[printerKey] = printerConfig;
  writeConfig(config);
}

export function removePrinter(printerKey) {
  const config = readConfig();
  if (!config.printers) return;
  delete config.printers[printerKey];
  writeConfig(config);
}
