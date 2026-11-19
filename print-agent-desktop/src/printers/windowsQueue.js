import { execFile, execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { getAppDir } from '../config.js';

const execFileAsync = promisify(execFile);

/**
 * How long to wait for the spooler call. Generous on purpose: this no longer
 * blocks anything (see the note on printToWindowsQueue), so the only cost of
 * waiting is the ticket itself being late, and a first-run compile on a slow
 * counter PC genuinely can take 20s+. The old 15s limit was being hit by work
 * that would have succeeded a few seconds later.
 */
const SPOOLER_TIMEOUT_MS = 40000;
/** The share route reaches the SAME queue, so it gets a short leash. */
const SHARE_TIMEOUT_MS = 15000;
const LIST_QUEUES_TIMEOUT_MS = 8000;

/**
 * The C# that hands raw bytes to the spooler (winspool.drv) rather than copying
 * to `\\localhost\<name>`. The UNC route needs the printer SHARED under a share
 * name that exactly equals its printer name — which a USB printer plugged into
 * the counter PC is not, by default. That is why a queue could show READY here
 * and still print nothing: detection uses Get-Printer, delivery used file
 * sharing, and the two agree right up until you press Test.
 *
 * RAW is required. Any other datatype hands the bytes to the driver, which
 * re-renders them as a graphic and turns ESC/POS control codes into mojibake.
 */
const RAW_PRINT_CS = `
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
`;

/**
 * Where the compiled helper is cached, named after a hash of the C# above so a
 * changed helper rebuilds itself and a stale one can never be loaded by a newer
 * agent. Without this cache `Add-Type -TypeDefinition` compiles the C# afresh
 * for EVERY ticket — it shells out to csc.exe, writes a temp assembly and waits
 * for the antivirus to scan it, which on a weak counter PC is most of a
 * ten-second wait per print, repeated all day.
 */
const CS_HASH = crypto.createHash('sha256').update(RAW_PRINT_CS).digest('hex').slice(0, 8);
function helperDllPath() {
  try {
    return path.join(getAppDir(), `rbrawprint-${CS_HASH}.dll`);
  } catch {
    return path.join(process.env.TEMP || 'C:\\Windows\\Temp', `rbrawprint-${CS_HASH}.dll`);
  }
}

/**
 * Load the cached assembly if it is there, build and cache it if it is not, and
 * fall back to a plain in-memory compile if the cache cannot be written (a
 * locked-down AppData, a roaming profile, an antivirus quarantine — none of
 * which should cost the shop its printing).
 *
 * The C# lives in a here-string assigned at column 0: PowerShell requires the
 * closing `"@` to start its own line, and nesting it inside the `if` below is
 * the kind of detail that silently breaks a parse on someone else's machine.
 *
 * Name and path arrive by ENVIRONMENT, never interpolated: real printers are
 * called things like `EPSON TM-T82 ReceiptSA4 (Copy 1)`, and spaces,
 * parentheses and quotes all mean something to both PowerShell and cmd.
 */
const RAW_PRINT_PS = `
$ErrorActionPreference = 'Stop'
$src = @"
${RAW_PRINT_CS}
"@
$dll = $env:RB_DLL
if ($dll -and (Test-Path $dll)) {
  try { Add-Type -Path $dll } catch { Remove-Item -Force -ErrorAction SilentlyContinue $dll }
}
if (-not ([Management.Automation.PSTypeName]'RBRawPrinter').Type) {
  if ($dll) {
    try { Add-Type -TypeDefinition $src -OutputAssembly $dll -PassThru | Out-Null }
    catch { Add-Type -TypeDefinition $src }
  } else {
    Add-Type -TypeDefinition $src
  }
}
[RBRawPrinter]::Send($env:RB_PRINTER, $env:RB_FILE)
`;

/**
 * One print at a time, per process.
 *
 * Printing used to be synchronous, which serialised it as a side effect. Now
 * that it yields, a rush of tickets would otherwise start a PowerShell process
 * each — on the kind of PC that is already too slow to compile C# in ten
 * seconds — and let a bill overtake the KOT it belongs to. This queue keeps the
 * old ordering and the old one-at-a-time behaviour; only the event-loop block
 * is gone. A failed ticket must never stall the ones behind it, hence settling
 * either way before the next starts.
 */
let printChain = Promise.resolve();
function queued(task) {
  const run = printChain.then(task, task);
  printChain = run.then(() => {}, () => {});
  return run;
}

const isTimeout = (err) => err?.code === 'ETIMEDOUT' || err?.killed === true || /ETIMEDOUT/i.test(err?.message || '');

const detailOf = (err, fallbackMsg) => {
  const stderr = err?.stderr ? String(err.stderr).trim() : '';
  const stdout = err?.stdout ? String(err.stdout).trim() : '';
  return stderr || stdout || err?.message || fallbackMsg;
};

/**
 * The printer queues Windows actually has, for the failure message.
 *
 * La Tinns (2026-11-11) was pointed at `RONGTA RP80 Printer(1)` — Windows's name
 * for a SECOND copy of a printer, created when the driver is installed again and
 * usually left pointing at a port the device is no longer on. Prints to it hang.
 * Nothing in the old error hinted at that, so the shop could not fix it without
 * us. Best-effort: a diagnostic must never be the reason a failure path hangs.
 */
async function listWindowsQueueNames() {
  try {
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name'],
      { encoding: 'utf-8', timeout: LIST_QUEUES_TIMEOUT_MS, windowsHide: true },
    );
    return String(stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/** The "which queue did you mean" half of a failure message. */
function queueHint(printerName, names) {
  if (!names.length) return '';
  const known = names.some((n) => n.toLowerCase() === String(printerName).toLowerCase());
  return ` Queues on this PC: ${names.join(', ')}.`
    + (known ? '' : ` "${printerName}" is not one of them — pick the exact name in the agent's settings.`);
}

/**
 * Print to a Windows-installed printer queue by name.
 *
 * ASYNCHRONOUS, and that is the point. This ran through execFileSync until
 * 2026-11-11, which blocked the agent's whole event loop for as long as the
 * printer took — up to 30s per ticket (15s spooler + 15s share fallback). The
 * socket cannot answer the server's keep-alive ping while the loop is blocked,
 * so a stalled printer dropped the connection with "ping timeout"; on reconnect
 * the server replayed the still-pending tickets, which blocked it again. One
 * jammed queue at La Tinns turned into an agent that looked permanently offline.
 * Nothing on this path may go back to a *Sync call.
 *
 * Tries the spooler first, then falls back to the historical
 * `copy /b \\localhost\<name>` share route so a site already working that way
 * keeps working — EXCEPT after a timeout, because that route reaches the very
 * same queue and can only stall the same way for another 15 seconds. If both
 * run and both fail the thrown error carries both reasons: a fallback that
 * hides why the primary path failed is how a printer stays broken for a week.
 *
 * @param {string} printerName - Name of the Windows printer queue
 * @param {Buffer} escposBytes - Raw ESC/POS bytes to print
 * @param {{ runSyncOverride?: Function, fsOverride?: object, listQueuesOverride?: Function }} [opts]
 */
export async function printToWindowsQueue(printerName, escposBytes, { runSyncOverride, fsOverride, listQueuesOverride } = {}) {
  if (!printerName) throw new Error('printerName required');
  // `runSyncOverride` keeps its name for the tests that already inject it: a
  // synchronous mock still works, because awaiting a plain value is a no-op and
  // a synchronous throw lands in the same try/catch as a rejection.
  const run = runSyncOverride || execFileAsync;
  const listQueues = listQueuesOverride || listWindowsQueueNames;
  const fsi = fsOverride || fs;

  return queued(async () => {
    const tmpDir = process.env.TEMP || 'C:\\Windows\\Temp';
    // Unique per ticket: two prints can now be in flight at once (the second
    // waiting on the queue above), and a shared name would have one unlink the
    // other's bytes out from under it.
    const tmpFile = path.join(tmpDir, `rbprint_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}.bin`);
    fsi.writeFileSync(tmpFile, escposBytes);

    try {
      try {
        await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', RAW_PRINT_PS], {
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: SPOOLER_TIMEOUT_MS,
          windowsHide: true,
          env: { ...process.env, RB_PRINTER: printerName, RB_FILE: tmpFile, RB_DLL: helperDllPath() },
        });
        return;
      } catch (spoolerErr) {
        const spoolerDetail = detailOf(spoolerErr, 'unknown spooler failure');

        if (isTimeout(spoolerErr)) {
          const names = await listQueues();
          throw Object.assign(
            new Error(
              `The printer queue "${printerName}" did not respond within ${Math.round(SPOOLER_TIMEOUT_MS / 1000)}s.`
              + ' Windows took the job but never finished it — such a queue is usually paused,'
              + ' offline, or pointing at a port the printer is no longer on.'
              + queueHint(printerName, names),
            ),
            { spoolerError: spoolerDetail, timedOut: true },
          );
        }

        try {
          await run('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + printerName], {
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: SHARE_TIMEOUT_MS,
            windowsHide: true,
          });
          return;
        } catch (copyErr) {
          const copyDetail = detailOf(copyErr, 'unknown copy /b failure');
          const names = await listQueues();
          const wrapped = new Error(
            `Windows print failed: ${spoolerDetail}`
            + ` | share fallback (\\\\localhost\\${printerName}) also failed: ${copyDetail}`
            + ' — if the printer is USB, it does NOT need sharing for the spooler route; check the queue name matches exactly.'
            + queueHint(printerName, names),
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
  });
}

/**
 * Detect Windows-installed printers via PowerShell Get-Printer.
 * Returns [{ name, type: 'windows', address, port }]
 *
 * Still synchronous, deliberately: its only caller is the setup page, which runs
 * with the agent socket stopped (see main.js's onOpenSettings). Nothing on the
 * printing path may call it.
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
