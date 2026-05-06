import fs from 'fs';
import path from 'path';
import os from 'os';

const APP_DIR = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'RestroBomb Print Agent'
);
const CONFIG_PATH = path.join(APP_DIR, 'config.json');

const DEFAULT_CONFIG = {
  serverUrl: 'https://api.restrobomb.com',
  agentToken: '',
  printer: {
    type: 'windows',
    name: '',
    ip: '',
    port: 9100,
  },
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
  return { ...config, printers: config.printers || {} };
}

export function setPrinter(printerKey, printerConfig) {
  const config = readConfig();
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
