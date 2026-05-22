import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * Print to a Windows-installed printer queue by name.
 * @param {string} printerName - Name of the Windows printer queue
 * @param {Buffer} escposBytes - Raw ESC/POS bytes to print
 * @param {{ runSyncOverride?: Function, fsOverride?: object }} [opts]
 */
export async function printToWindowsQueue(printerName, escposBytes, { runSyncOverride, fsOverride } = {}) {
  if (!printerName) throw new Error('printerName required');
  const runSync = runSyncOverride || execFileSync;
  const fsi = fsOverride || fs;
  const tmpDir = process.env.TEMP || 'C:\\Windows\\Temp';
  const tmpFile = path.join(tmpDir, 'rbprint_' + Date.now() + '.bin');
  fsi.writeFileSync(tmpFile, escposBytes);
  try {
    runSync('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + printerName], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000,
      windowsHide: true,
    });
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    const stdout = err?.stdout ? String(err.stdout).trim() : '';
    const detail = stderr || stdout || err?.message || 'unknown copy /b failure';
    const wrapped = new Error(`Windows print failed: ${detail}`);
    wrapped.exitCode = err?.status;
    wrapped.stderr = stderr;
    throw wrapped;
  } finally {
    try { fsi.unlinkSync(tmpFile); } catch { /* ignore cleanup errors */ }
  }
}

/**
 * Detect Windows-installed printers via PowerShell Get-Printer.
 * Returns [{ name, type: 'windows', address, port }]
 */
export function detectWindowsPrinters() {
  try {
    const raw = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        'Get-Printer | Select-Object -Property Name,PortName,PrinterStatus | ConvertTo-Json',
      ],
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
