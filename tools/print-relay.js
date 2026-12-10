#!/usr/bin/env node

/**
 * RestroBomb Print Relay Agent
 *
 * Runs on any device inside the restaurant's WiFi network.
 * Polls the cloud server for pending print jobs and delivers them
 * to the local thermal printer via raw TCP (ESC/POS, port 9100).
 *
 * Usage:
 *   node print-relay.js
 *
 * Environment variables, or a .env file in either:
 *   - tools/ (next to this script), or
 *   - your current working directory (e.g. repo root if you run: node tools/print-relay.js)
 *   API_URL           — Node API base, same as dashboard (e.g. https://app.restrobomb.com/api/v1)
 *   PRINT_RELAY_KEY   — Preferred: long-lived key from Dashboard → Settings → Print relay (shown once when created)
 *   AUTH_TOKEN        — Fallback: JWT from dashboard login (expires; not ideal for unattended relay)
 *   PRINTER_IP                  — Local thermal printer IP (e.g. 192.168.1.50)
 *   PRINTER_PORT                — Printer port (default: 9100)
 *   PRINTER_CONNECT_TIMEOUT_MS  — TCP connect + send timeout (default: 15000)
 *   POLL_INTERVAL               — Seconds between polls (default: 3)
 */

import net from 'net';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

// ── Load .env: tools/.env then cwd/.env; later file fills missing or whitespace-only values ──
const __dirname = dirname(fileURLToPath(import.meta.url));

function applyDotEnvContent(raw) {
  let text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx < 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (!key) continue;
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    val = val.trim();
    if (!val) continue;
    const cur = process.env[key];
    if (cur === undefined || String(cur).trim() === '') {
      process.env[key] = val;
    }
  }
}

for (const envPath of [resolve(__dirname, '.env'), resolve(process.cwd(), '.env')]) {
  try {
    applyDotEnvContent(readFileSync(envPath, 'utf8'));
  } catch {
    /* missing or unreadable */
  }
}
// CI-CD Trigger for CMS
const API_URL = process.env.API_URL?.replace(/\/$/, '');
const BEARER_TOKEN = (process.env.PRINT_RELAY_KEY || process.env.AUTH_TOKEN || '').trim();
const PRINTER_IP = process.env.PRINTER_IP;
const PRINTER_PORT = Number(process.env.PRINTER_PORT) || 9100;
const PRINTER_CONNECT_TIMEOUT_MS = Number(process.env.PRINTER_CONNECT_TIMEOUT_MS) || 15000;
const POLL_INTERVAL = (Number(process.env.POLL_INTERVAL) || 3) * 1000;

if (!API_URL || !BEARER_TOKEN || !PRINTER_IP) {
  console.error('Missing required environment variables:');
  if (!API_URL) console.error('  API_URL — e.g. https://app.restrobomb.com/api/v1');
  if (!BEARER_TOKEN) {
    console.error('  PRINT_RELAY_KEY — generate in Dashboard → Settings → Print relay (recommended)');
    console.error('  AUTH_TOKEN — JWT fallback from dashboard login');
  }
  if (!PRINTER_IP) console.error('  PRINTER_IP — e.g. 192.168.1.50');
  console.error('');
  console.error('.env load order (non-empty shell env wins; then tools/.env; cwd .env fills blanks):');
  console.error(`  1. ${resolve(__dirname, '.env')}`);
  console.error(`  2. ${resolve(process.cwd(), '.env')}`);
  process.exit(1);
}

// ── HTTP helpers ──

async function parseJsonResponse(res, label) {
  const text = await res.text();
  const ct = res.headers.get('content-type') || '';
  const trimmed = text.trimStart();
  if (!res.ok) {
    const snippet = trimmed.slice(0, 200).replace(/\s+/g, ' ');
    throw new Error(`API ${res.status} ${label}: ${snippet || '(empty body)'}`);
  }
  if (trimmed.startsWith('<') || /text\/html/i.test(ct)) {
    throw new Error(
      `API returned HTML instead of JSON (${label}). Fix API_URL — it must be the Node API base ` +
        `(same as dashboard: …/api/v1), not the customer scan-to-order or marketing host.`
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON from API (${label}): ${trimmed.slice(0, 120)}`);
  }
}

async function apiGet(path) {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${BEARER_TOKEN}` },
  });
  return parseJsonResponse(res, `GET ${path}`);
}

async function apiPatch(path, body) {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${BEARER_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return parseJsonResponse(res, `PATCH ${path}`);
}

// ── Printer ──

function sendToPrinter(buffer) {
  const ms = PRINTER_CONNECT_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      fn();
    };

    const socket = net.createConnection({ host: PRINTER_IP, port: PRINTER_PORT }, () => {
      socket.write(buffer, (err) => {
        if (err) {
          socket.destroy();
          done(() => reject(err));
          return;
        }
        socket.end();
      });
    });

    const t = setTimeout(() => {
      socket.destroy();
      done(() =>
        reject(
          new Error(
            `No response from printer at ${PRINTER_IP}:${PRINTER_PORT} within ${ms}ms. ` +
              `Run the relay on the same LAN as the printer, confirm the IP (printer config page / router DHCP), ` +
              `and test: nc -zv ${PRINTER_IP} ${PRINTER_PORT}`
          )
        )
      );
    }, ms);

    socket.on('error', (err) => {
      socket.destroy();
      done(() => reject(err));
    });
    socket.on('close', () => {
      done(() => resolve());
    });
  });
}

// ── Main loop ──

let consecutiveErrors = 0;

async function pollAndPrint() {
  try {
    const jobs = await apiGet('/restaurants/me/print-jobs');
    consecutiveErrors = 0;

    if (!jobs.length) return;

    for (const job of jobs) {
      const label = job.label || job._id;
      try {
        const buffer = Buffer.from(job.payload, 'base64');
        await sendToPrinter(buffer);
        await apiPatch(`/restaurants/me/print-jobs/${job._id}/done`, { success: true });
        console.log(`[✓] Printed: ${label}`);
      } catch (err) {
        console.error(`[✗] Failed: ${label} — ${err.message}`);
        try {
          await apiPatch(`/restaurants/me/print-jobs/${job._id}/done`, {
            success: false,
            failReason: err.message,
          });
        } catch {
          // ignore ack failure
        }
      }
    }
  } catch (err) {
    consecutiveErrors++;
    if (consecutiveErrors <= 3 || consecutiveErrors % 20 === 0) {
      console.error(`[!] Poll error (${consecutiveErrors}): ${err.message}`);
    }
  }
}

console.log('');
console.log('  ╔═══════════════════════════════════════╗');
console.log('  ║     RestroBomb Print Relay Agent       ║');
console.log('  ╚═══════════════════════════════════════╝');
console.log('');
console.log(`  Server:  ${API_URL}`);
console.log(`  Printer: ${PRINTER_IP}:${PRINTER_PORT} (connect ${PRINTER_CONNECT_TIMEOUT_MS}ms)`);
console.log(`  Poll:    every ${POLL_INTERVAL / 1000}s`);
console.log(`  Auth:    ${process.env.PRINT_RELAY_KEY ? 'PRINT_RELAY_KEY' : 'AUTH_TOKEN (JWT)'}`);
console.log('');
console.log('  Waiting for print jobs...');
console.log('');

// Initial poll, then interval
pollAndPrint();
setInterval(pollAndPrint, POLL_INTERVAL);
