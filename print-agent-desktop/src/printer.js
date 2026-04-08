import { execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

/**
 * Detect Windows-installed printers via PowerShell.
 * Returns [{ name, type: 'windows', address }]
 */
function detectWindowsPrinters() {
  try {
    const raw = execFileSync(
      'powershell',
      ['-NoProfile', '-Command', 'Get-Printer | Select-Object -Property Name,PortName,PrinterStatus | ConvertTo-Json'],
      { encoding: 'utf-8', timeout: 10000, windowsHide: true }
    );
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((p) => p.Name)
      .map((p) => ({
        name: p.Name,
        type: 'windows',
        address: p.Name,
        port: p.PortName || '',
      }));
  } catch {
    return [];
  }
}

/**
 * Scan local subnet for open port 9100 (raw ESC/POS printers).
 * Returns [{ name, type: 'lan', address, port: 9100 }]
 */
async function scanLanPrinters() {
  const ifaces = os.networkInterfaces();
  const subnets = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal && iface.netmask === '255.255.255.0') {
        const parts = iface.address.split('.');
        subnets.push(parts[0] + '.' + parts[1] + '.' + parts[2]);
      }
    }
  }

  const found = [];
  const TIMEOUT = 300;

  function probe(ip) {
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: ip, port: 9100, timeout: TIMEOUT }, () => {
        sock.destroy();
        resolve(ip);
      });
      sock.on('error', () => resolve(null));
      sock.on('timeout', () => {
        sock.destroy();
        resolve(null);
      });
    });
  }

  for (const subnet of subnets) {
    for (let batch = 1; batch <= 254; batch += 30) {
      const promises = [];
      for (let i = batch; i < Math.min(batch + 30, 255); i++) {
        promises.push(probe(subnet + '.' + i));
      }
      const results = await Promise.all(promises);
      for (const ip of results) {
        if (ip) {
          found.push({
            name: 'LAN Printer (' + ip + ')',
            type: 'lan',
            address: ip,
            port: 9100,
          });
        }
      }
    }
  }

  return found;
}

/**
 * Detect all available printers: Windows + LAN scan.
 */
export async function detectPrinters() {
  const [winPrinters, lanPrinters] = await Promise.all([
    Promise.resolve(detectWindowsPrinters()),
    scanLanPrinters(),
  ]);
  return [...winPrinters, ...lanPrinters];
}

/**
 * Send raw ESC/POS buffer to a printer.
 * @param {{ type: 'windows'|'lan', name?: string, ip?: string, port?: number }} config
 * @param {Buffer} buffer
 */
export async function printBuffer(config, buffer) {
  if (config.type === 'windows' && config.name) {
    const tmpDir = process.env.TEMP || 'C:\\Windows\\Temp';
    const tmpFile = path.join(tmpDir, 'rbprint_' + Date.now() + '.bin');
    fs.writeFileSync(tmpFile, buffer);
    try {
      execFileSync('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + config.name], {
        stdio: 'ignore',
        timeout: 15000,
        windowsHide: true,
      });
    } finally {
      try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
    return;
  }

  if (config.type === 'lan' && config.ip) {
    const port = config.port || 9100;
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: config.ip, port }, () => {
        sock.write(buffer, (err) => {
          if (err) { sock.destroy(); reject(err); return; }
          sock.end();
        });
      });
      const t = setTimeout(() => { sock.destroy(); reject(new Error('Printer timeout')); }, 12000);
      sock.on('error', (err) => { clearTimeout(t); reject(err); });
      sock.on('close', () => { clearTimeout(t); resolve(); });
    });
  }

  throw new Error('Unknown printer type: ' + config.type);
}

/**
 * Send a test print to verify the printer works.
 */
export async function testPrint(config) {
  const ESC = 0x1b;
  const GS = 0x1d;
  const lines = [
    Buffer.from([ESC, 0x40]),
    Buffer.from([ESC, 0x61, 0x01]),
    Buffer.from([ESC, 0x45, 0x01]),
    Buffer.from('RestroBomb Print Agent\n'),
    Buffer.from([ESC, 0x45, 0x00]),
    Buffer.from('--------------------------------\n'),
    Buffer.from('Test print successful!\n'),
    Buffer.from(new Date().toLocaleString('en-IN') + '\n'),
    Buffer.from('--------------------------------\n'),
    Buffer.from('\n\n\n'),
    Buffer.from([GS, 0x56, 0x00]),
  ];
  const buffer = Buffer.concat(lines);
  await printBuffer(config, buffer);
}
