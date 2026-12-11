import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ensureAutostart, buildRegisterArgs } from '../src/autostart.js';

describe('autostart — buildRegisterArgs', () => {
  test('registers an ONLOGON scheduled task with highest privileges', () => {
    const args = buildRegisterArgs('C:\\Program Files\\RestroBomb\\agent.exe');
    assert.equal(args[0], '/Create');
    assert.ok(args.includes('/SC'));
    assert.ok(args.includes('ONLOGON'));
    assert.ok(args.includes('/F'), 'must overwrite an existing task or upgrades leave a stale one');
    assert.ok(args.includes('RestroBombPrintAgent'));
  });

  test('quotes the exe path — Program Files has a space in it', () => {
    const args = buildRegisterArgs('C:\\Program Files\\RestroBomb\\agent.exe');
    const tr = args[args.indexOf('/TR') + 1];
    assert.equal(tr, '"C:\\Program Files\\RestroBomb\\agent.exe"');
  });
});

describe('autostart — ensureAutostart', () => {
  test('does nothing off Windows, and says so rather than failing', async () => {
    const res = await ensureAutostart({ platform: 'darwin', exePath: '/x', run: async () => { throw new Error('must not run'); } });
    assert.equal(res.ok, true);
    assert.equal(res.skipped, 'not-windows');
  });

  test('registers the task on Windows', async () => {
    let called = null;
    const res = await ensureAutostart({
      platform: 'win32', exePath: 'C:\\rb\\agent.exe',
      run: async (cmd, args) => { called = { cmd, args }; },
    });
    assert.equal(res.ok, true);
    assert.equal(called.cmd, 'schtasks');
    assert.ok(called.args.includes('RestroBombPrintAgent'));
  });

  test('a failure to register never stops the agent starting', async () => {
    const res = await ensureAutostart({
      platform: 'win32', exePath: 'C:\\rb\\agent.exe',
      run: async () => { throw new Error('Access is denied.'); },
    });
    assert.equal(res.ok, false);
    assert.match(res.error, /Access is denied/);
  });
});
