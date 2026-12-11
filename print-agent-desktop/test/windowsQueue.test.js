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
    // Unique per job: prints now run concurrently-safe, so two tickets in the same
    // millisecond must not share (and unlink) one temp file.
    assert.match(captured.env.RB_FILE, /rbprint_[0-9a-z]+_[0-9a-f]+\.bin$/);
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
  test('never blocks the event loop while the printer is slow', async () => {
    // THE bug behind La Tinns (2026-11-11): printing ran through execFileSync, so a
    // stalled queue froze the whole agent for up to 30s (15s spooler + 15s share).
    // The socket could not answer the server's keep-alive ping in that window, so it
    // dropped with "ping timeout", and on reconnect the server replayed the same
    // pending tickets — which froze it again. Printing must yield.
    const order = [];
    const mockRunSync = () => new Promise((resolve) => setTimeout(() => { order.push('print'); resolve(''); }, 20));
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    const printing = mod.printToWindowsQueue('Slow', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs });
    const ping = new Promise((resolve) => setImmediate(() => { order.push('ping'); resolve(); }));

    await Promise.all([printing, ping]);
    assert.deepEqual(order, ['ping', 'print'], 'the agent answered a ping while the printer was busy');
  });

  test('skips the share fallback when the spooler call timed out', async () => {
    // \\localhost\<name> goes to the SAME queue. If that queue just stalled for 30s,
    // copying to it stalls too — 15 more seconds spent to learn nothing.
    const calls = [];
    const mockRunSync = (cmd) => {
      calls.push(cmd);
      const e = new Error('spawnSync powershell ETIMEDOUT');
      e.code = 'ETIMEDOUT'; e.killed = true;
      throw e;
    };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await assert.rejects(
      () => mod.printToWindowsQueue('RONGTA RP80 Printer(1)', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs, listQueuesOverride: async () => [] }),
      (err) => {
        assert.deepEqual(calls, ['powershell'], 'copy /b must not be attempted after a timeout');
        assert.match(err.message, /did not respond/i);
        assert.doesNotMatch(err.message, /network name/i);
        return true;
      },
    );
  });

  test('a failure names the queues this PC actually has', async () => {
    // La Tinns was pointed at "RONGTA RP80 Printer(1)" — Windows's name for a SECOND
    // copy of the printer, usually left on a port the device is no longer on. Nobody
    // could see that from the error, so the shop had no way to self-serve.
    const mockRunSync = () => { const e = new Error('ETIMEDOUT'); e.code = 'ETIMEDOUT'; throw e; };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await assert.rejects(
      () => mod.printToWindowsQueue('RONGTA RP80 Printer(1)', Buffer.from([0x1b]), {
        runSyncOverride: mockRunSync, fsOverride: mockFs,
        listQueuesOverride: async () => ['RONGTA RP80 Printer', 'Microsoft Print to PDF'],
      }),
      (err) => {
        assert.match(err.message, /RONGTA RP80 Printer, Microsoft Print to PDF/);
        assert.match(err.message, /is not one of them/i);
        return true;
      },
    );
  });

  test('a queue name that DOES exist is not reported as missing', async () => {
    const mockRunSync = () => { const e = new Error('ETIMEDOUT'); e.code = 'ETIMEDOUT'; throw e; };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };
    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await assert.rejects(
      () => mod.printToWindowsQueue('RONGTA RP80 Printer', Buffer.from([0x1b]), {
        runSyncOverride: mockRunSync, fsOverride: mockFs,
        listQueuesOverride: async () => ['RONGTA RP80 Printer'],
      }),
      (err) => {
        assert.doesNotMatch(err.message, /is not one of them/i);
        return true;
      },
    );
  });

  test('reuses the compiled helper instead of rebuilding it per ticket', async () => {
    // Add-Type compiles C# at runtime. On a slow counter PC with antivirus that alone
    // can eat most of the timeout, on EVERY ticket. Compile once, then load the dll.
    let captured = null;
    const mockRunSync = (_cmd, args, opts) => { captured = { args, opts }; return ''; };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await mod.printToWindowsQueue('X', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs });

    assert.match(captured.opts.env.RB_DLL, /rbrawprint-[0-9a-f]{8}\.dll$/, 'dll path is content-addressed, so a changed helper rebuilds itself');
    assert.match(captured.args.join(' '), /Add-Type -Path \$dll/, 'loads the prebuilt assembly when it is there');
    assert.match(captured.args.join(' '), /-OutputAssembly \$dll/, 'and builds it the first time');
  });

  test('two tickets at once do not share one temp file', async () => {
    const files = [];
    const mockRunSync = (_cmd, _args, opts) => new Promise((r) => setTimeout(() => { files.push(opts.env.RB_FILE); r(''); }, 5));
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };
    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await Promise.all([
      mod.printToWindowsQueue('A', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs }),
      mod.printToWindowsQueue('A', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs }),
    ]);
    assert.equal(new Set(files).size, 2);
  });

  test('runs one print at a time, in order', async () => {
    // A weak counter PC must not be handed five PowerShell processes at once, and a
    // bill must not overtake its KOT. Serialised, but without blocking the loop.
    const live = { now: 0, max: 0 };
    const seen = [];
    const mockRunSync = (_cmd, _args, opts) => new Promise((resolve) => {
      live.now += 1; live.max = Math.max(live.max, live.now);
      setTimeout(() => { seen.push(opts.env.RB_PRINTER); live.now -= 1; resolve(''); }, 5);
    });
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };
    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await Promise.all(['one', 'two', 'three'].map((n) =>
      mod.printToWindowsQueue(n, Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs })));
    assert.equal(live.max, 1, 'never two PowerShell processes at once');
    assert.deepEqual(seen, ['one', 'two', 'three']);
  });

  test('one failed ticket does not stop the next from printing', async () => {
    // A fails BOTH routes; B must still go out rather than inheriting A's fate
    // from the shared one-at-a-time queue.
    const mockRunSync = (_cmd, _args, opts) => {
      const target = opts?.env?.RB_PRINTER ?? (_args || []).join(' ');
      if (/\bA\b/.test(String(target))) throw new Error('first one failed');
      return '';
    };
    const mockFs = { writeFileSync: () => {}, unlinkSync: () => {} };
    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    const a = mod.printToWindowsQueue('A', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs, listQueuesOverride: async () => [] });
    const b = mod.printToWindowsQueue('B', Buffer.from([0x1b]), { runSyncOverride: mockRunSync, fsOverride: mockFs });
    await assert.rejects(() => a);
    await b;
  });
});
