import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * Send the file at $env:RB_FILE to the queue named in $env:RB_PRINTER as RAW.
 *
 * Talks to the spooler directly (winspool.drv) instead of copying to
 * `\\localhost\<name>`. The UNC route needs the printer SHARED under a share
 * name that exactly equals its printer name — which a USB printer plugged into
 * the counter PC is not, by default. That is why a queue could show READY here
 * and still print nothing: detection uses Get-Printer, delivery used file
 * sharing, and the two agree right up until you press Test.
 *
 * RAW is required. Any other datatype hands the bytes to the driver, which
 * re-renders them as a graphic and turns ESC/POS control codes into mojibake.
 *
 * Name and path arrive by ENVIRONMENT, never interpolated into the script: real
 * printers are called things like `EPSON TM-T82 ReceiptSA4 (Copy 1)`, and
 * spaces, parentheses and quotes all mean something to both PowerShell and cmd.
 */
const RAW_PRINT_PS = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RBRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct DOCINFO { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
                          [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
                          [MarshalAs(UnmanagedType.LPWStr)] public string pDataType; }
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, ref DOCINFO di);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static void Send(string printerName, string filePath) {
    byte[] bytes = File.ReadAllBytes(filePath);
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero))
      throw new Exception("OpenPrinter failed for '" + printerName + "': " + Marshal.GetLastWin32Error());
    try {
      DOCINFO di = new DOCINFO();
      di.pDocName = "RestroBomb Ticket"; di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, ref di))
        throw new Exception("StartDocPrinter failed: " + Marshal.GetLastWin32Error());
      try {
        if (!StartPagePrinter(hPrinter))
          throw new Exception("StartPagePrinter failed: " + Marshal.GetLastWin32Error());
        IntPtr p = Marshal.AllocCoTaskMem(bytes.Length);
        try {
          Marshal.Copy(bytes, 0, p, bytes.Length);
          int written;
          if (!WritePrinter(hPrinter, p, bytes.Length, out written))
            throw new Exception("WritePrinter failed: " + Marshal.GetLastWin32Error());
          if (written != bytes.Length)
            throw new Exception("Short write: " + written + " of " + bytes.Length + " bytes");
        } finally { Marshal.FreeCoTaskMem(p); }
      } finally { EndPagePrinter(hPrinter); EndDocPrinter(hPrinter); }
    } finally { ClosePrinter(hPrinter); }
  }
}
"@
[RBRawPrinter]::Send($env:RB_PRINTER, $env:RB_FILE)
`;

/**
 * Print to a Windows-installed printer queue by name.
 *
 * Tries the spooler first, then falls back to the historical
 * `copy /b \\localhost\<name>` share route so a site already working that way
 * keeps working. If BOTH fail the thrown error carries both reasons — a
 * fallback that hides why the primary path failed is how a printer stays broken
 * for a week.
 *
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

  const detailOf = (err, fallbackMsg) => {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    const stdout = err?.stdout ? String(err.stdout).trim() : '';
    return stderr || stdout || err?.message || fallbackMsg;
  };

  try {
    try {
      runSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', RAW_PRINT_PS], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15000,
        windowsHide: true,
        env: { ...process.env, RB_PRINTER: printerName, RB_FILE: tmpFile },
      });
      return;
    } catch (spoolerErr) {
      const spoolerDetail = detailOf(spoolerErr, 'unknown spooler failure');
      try {
        runSync('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + printerName], {
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 15000,
          windowsHide: true,
        });
        return;
      } catch (copyErr) {
        const copyDetail = detailOf(copyErr, 'unknown copy /b failure');
        const wrapped = new Error(
          `Windows print failed: ${spoolerDetail}`
          + ` | share fallback (\\\\localhost\\${printerName}) also failed: ${copyDetail}`
          + ' — if the printer is USB, it does NOT need sharing for the spooler route; check the queue name matches exactly.',
        );
        wrapped.exitCode = copyErr?.status;
        wrapped.stderr = copyErr?.stderr ? String(copyErr.stderr).trim() : '';
        wrapped.spoolerError = spoolerDetail;
        throw wrapped;
      }
    }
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
