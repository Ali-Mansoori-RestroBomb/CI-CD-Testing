import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('windowsQueue driver', () => {
  test('prints via the spooler, with no share and no copy /b fallback', async () => {
    const calls = [];
    const mockRunSync = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return ''; };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await mod.printToWindowsQueue('EPSON TM-T82 ReceiptSA4 (Copy 1)', Buffer.from([0x1b]), {
      runSyncOverride: mockRunSync, fsOverride: mockFs,
    });

    // One call only — the share route must not run when the spooler succeeded.
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, 'powershell');
    assert.ok(!calls.some((c) => c.cmd === 'cmd'), 'copy /b must not be attempted');
    // RAW datatype: anything else re-renders ESC/POS through the driver as a graphic.
    assert.match(calls[0].args.join(' '), /"RAW"/);
  });

  test('passes the printer name by ENV, never interpolated into the script', async () => {
    // `EPSON TM-T82 ReceiptSA4 (Copy 1)` — spaces AND parentheses, both of which
    // mean something to PowerShell and to cmd. This is the real queue name that
    // produced "The network name cannot be found" at Take and Treat.
    const NAME = 'EPSON TM-T82 ReceiptSA4 (Copy 1)';
    let captured = null;
    const mockRunSync = (_cmd, _args, opts) => { captured = opts; return ''; };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await mod.printToWindowsQueue(NAME, Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs });

    assert.equal(captured.env.RB_PRINTER, NAME);
    assert.match(captured.env.RB_FILE, /rbprint_\d+\.bin$/);
  });

  test('falls back to the share route when the spooler call fails', async () => {
    const calls = [];
    const mockRunSync = (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      if (cmd === 'powershell') { const e = new Error('spooler boom'); e.stderr = Buffer.from('OpenPrinter failed'); throw e; }
      return '';
    };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    // Resolves: a site already working over a shared queue must keep working.
    await mod.printToWindowsQueue('Shared Printer', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs });

    assert.deepEqual(calls.map((c) => c.cmd), ['powershell', 'cmd']);
    assert.ok(calls[1].args.join(' ').includes('\\\\localhost\\Shared Printer'));
  });

  test('when both routes fail the error carries BOTH reasons', async () => {
    const mockRunSync = (cmd) => {
      if (cmd === 'powershell') { const e = new Error('ps failed'); e.stderr = Buffer.from('OpenPrinter failed for X: 1801'); throw e; }
      const e = new Error('copy failed'); e.stderr = Buffer.from('The network name cannot be found.'); e.status = 1; throw e;
    };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await assert.rejects(
      () => mod.printToWindowsQueue('Ghost', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs }),
      (err) => {
        // A fallback that hides why the PRIMARY path failed is how a printer
        // stays broken for a week — both reasons must survive.
        assert.match(err.message, /OpenPrinter failed for X: 1801/);
        assert.match(err.message, /network name cannot be found/i);
        assert.equal(err.spoolerError, 'OpenPrinter failed for X: 1801');
        return true;
      },
    );
  });

  test('always deletes the temp spool file, even when both routes fail', async () => {
    let unlinked = 0;
    const mockRunSync = () => { throw new Error('nope'); };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => { unlinked++; } };
    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await assert.rejects(() => mod.printToWindowsQueue('X', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs }));
    assert.equal(unlinked, 1);
  });

  test('printToWindowsQueue throws with stderr text on failure', async () => {
    let capturedOpts = null;
    const mockRunSync = (_cmd, _args, opts) => {
      const err = new Error('Command failed');
      err.stderr = Buffer.from('The system cannot find the printer.\r\n');
      err.status = 1;
      capturedOpts = opts;
      throw err;
    };
    // Stub fs so the test does not touch the real filesystem (no C:\Windows\Temp on macOS/CI).
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await assert.rejects(
      () => mod.printToWindowsQueue('NoSuchPrinter', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs }),
      (err) => /cannot find the printer/i.test(err.message),
    );
    // Verify the opts object passed to runSync has the expected stdio shape.
    assert.deepEqual(capturedOpts?.stdio, ['ignore', 'pipe', 'pipe']);
  });
});
