import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('windowsQueue driver', () => {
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
