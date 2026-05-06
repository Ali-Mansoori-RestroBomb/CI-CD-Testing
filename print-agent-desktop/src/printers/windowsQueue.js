import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * Print to a Windows-installed printer queue by name.
 * @param {string} printerName - Name of the Windows printer queue
 * @param {Buffer} escposBytes - Raw ESC/POS bytes to print
 */
export async function printToWindowsQueue(printerName, escposBytes) {
  if (!printerName) throw new Error('printerName required');
  const tmpDir = process.env.TEMP || 'C:\\Windows\\Temp';
  const tmpFile = path.join(tmpDir, 'rbprint_' + Date.now() + '.bin');
  fs.writeFileSync(tmpFile, escposBytes);
  try {
    execFileSync('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + printerName], {
      stdio: 'ignore',
      timeout: 15000,
      windowsHide: true,
    });
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      /* ignore cleanup errors */
    }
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
