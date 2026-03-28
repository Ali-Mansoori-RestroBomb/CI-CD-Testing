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
 * Environment variables (or .env file in same directory):
 *   API_URL           — Server API base URL (e.g. https://api.restrobomb.com/api/v1)
 *   PRINT_RELAY_KEY   — Preferred: long-lived key from Dashboard → Settings → Print relay (shown once when created)
 *   AUTH_TOKEN        — Fallback: JWT from dashboard login (expires; not ideal for unattended relay)
 *   PRINTER_IP        — Local thermal printer IP (e.g. 192.168.1.50)
 *   PRINTER_PORT      — Printer port (default: 9100)
 *   POLL_INTERVAL     — Seconds between polls (default: 3)
 */

import net from 'net';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

// ── Load .env from script directory ──
const __dirname = dirname(fileURLToPath(import.meta.url));
try {
  const envPath = resolve(__dirname, '.env');
  const envContent = readFileSync(envPath, 'utf8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx < 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
} catch {
  // no .env file, use existing env vars
}

const API_URL = process.env.API_URL?.replace(/\/$/, '');
const BEARER_TOKEN = (process.env.PRINT_RELAY_KEY || process.env.AUTH_TOKEN || '').trim();
const PRINTER_IP = process.env.PRINTER_IP;
const PRINTER_PORT = Number(process.env.PRINTER_PORT) || 9100;
const POLL_INTERVAL = (Number(process.env.POLL_INTERVAL) || 3) * 1000;

if (!API_URL || !BEARER_TOKEN || !PRINTER_IP) {
  console.error('Missing required environment variables:');
  if (!API_URL) console.error('  API_URL — e.g. https://api.restrobomb.com/api/v1');
  if (!BEARER_TOKEN) {
    console.error('  PRINT_RELAY_KEY — generate in Dashboard → Settings → Print relay (recommended)');
    console.error('  AUTH_TOKEN — JWT fallback from dashboard login');
  }
  if (!PRINTER_IP) console.error('  PRINTER_IP — e.g. 192.168.1.50');
  process.exit(1);
}

// ── HTTP helpers ──

async function apiGet(path) {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${BEARER_TOKEN}` },
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  return res.json();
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
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  return res.json();
}

// ── Printer ──

function sendToPrinter(buffer) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: PRINTER_IP, port: PRINTER_PORT }, () => {
      socket.write(buffer, (err) => {
        if (err) {
          socket.destroy();
          reject(err);
          return;
        }
        socket.end();
      });
    });
    const t = setTimeout(() => {
      socket.destroy();
      reject(new Error('Printer connection timed out'));
    }, 10000);
    socket.on('error', (err) => {
      clearTimeout(t);
      reject(err);
    });
    socket.on('close', () => {
      clearTimeout(t);
      resolve();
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
console.log(`  Printer: ${PRINTER_IP}:${PRINTER_PORT}`);
console.log(`  Poll:    every ${POLL_INTERVAL / 1000}s`);
console.log(`  Auth:    ${process.env.PRINT_RELAY_KEY ? 'PRINT_RELAY_KEY' : 'AUTH_TOKEN (JWT)'}`);
console.log('');
console.log('  Waiting for print jobs...');
console.log('');

// Initial poll, then interval
pollAndPrint();
setInterval(pollAndPrint, POLL_INTERVAL);
