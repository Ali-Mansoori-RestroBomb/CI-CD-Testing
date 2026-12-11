/**
 * Invoking npm as a child process is platform-specific, and getting it wrong
 * fails only on Windows — which is the one platform the installer build runs on.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { npmRunner } from '../installer/npmRunner.js';

describe('npmRunner', () => {
  test('uses a shell on Windows, where npm is a .cmd and not an executable', () => {
    assert.equal(npmRunner('win32').shell, true);
  });

  test('does NOT use a shell on macOS or Linux', () => {
    // A shell there is pure risk with no benefit — npm is a real executable.
    assert.equal(npmRunner('darwin').shell, false);
    assert.equal(npmRunner('linux').shell, false);
  });

  test('always invokes plain `npm`, never `npm.cmd`', () => {
    // Naming npm.cmd directly looks like the obvious Windows fix and is not:
    // Node refuses to spawn .cmd/.bat without a shell since the CVE-2024-27980
    // hardening, so it swaps ENOENT for EINVAL. With a shell, `npm` resolves.
    for (const p of ['win32', 'darwin', 'linux']) {
      assert.equal(npmRunner(p).file, 'npm');
    }
  });

  test('falls back to the running platform when none is given', () => {
    assert.equal(npmRunner().shell, process.platform === 'win32');
  });
});
