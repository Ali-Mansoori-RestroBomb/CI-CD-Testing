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

export function readConfig() {
  ensureAppDir();
  if (!fs.existsSync(CONFIG_PATH)) return { ...DEFAULT_CONFIG };
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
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
