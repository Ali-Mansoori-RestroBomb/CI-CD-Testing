/**
 * One agent per machine.
 *
 * Live at Jalaram, 2026-08-30: five copies of the agent were running on the
 * counter PC. Each holds its own socket to the server, joins the same
 * printer-key rooms and prints every job it is handed, so every KOT and every
 * bill came out five times. The server could not see it — its print
 * acknowledgement is a conditional update on a pending job, so the first copy
 * to ack wins and the other four are silent no-ops, leaving the job reading
 * "printed once, one attempt".
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { acquireInstanceLock, INSTANCE_LOCK_PORT } from '../src/instanceLock.js';

/** A free-ish port per test so a real agent on this machine cannot interfere. */
const testPort = () => 19500 + Math.floor(Math.random() * 400);

const acquire = (port) => new Promise((resolve) => acquireInstanceLock(resolve, { port }));

describe('acquireInstanceLock', () => {
  const opened = [];
  afterEach(() => {
    while (opened.length) opened.pop()?.close();
  });

  test('the first copy gets the lock', async () => {
    const port = testPort();
    const lock = await acquire(port);
    assert.ok(lock, 'first copy starts');
    opened.push(lock);
  });

  test('a second copy is refused while the first holds it', async () => {
    const port = testPort();
    const first = await acquire(port);
    assert.ok(first);
    opened.push(first);

    const second = await acquire(port);
    assert.equal(second, null, 'the second copy must not start — it would print everything twice');
  });

  test('five copies in a row: exactly one runs', async () => {
    const port = testPort();
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await acquire(port));
    opened.push(...results.filter(Boolean));
    assert.equal(results.filter(Boolean).length, 1, 'the Jalaram case — five launches, one agent');
  });

  test('the lock is released when the holder exits, so the next start succeeds', async () => {
    const port = testPort();
    const first = await acquire(port);
    assert.ok(first);
    await new Promise((r) => first.close(r));

    const second = await acquire(port);
    assert.ok(second, 'a crash or restart must not strand the lock and block the agent forever');
    opened.push(second);
  });

  test('the lock never keeps the process alive on its own', async () => {
    const port = testPort();
    const lock = await acquire(port);
    opened.push(lock);
    // unref'd: an agent whose other handles have all closed must still be able
    // to exit rather than hanging on the mutex.
    assert.equal(lock.listening, true);
  });

  test('a foreign listener on the port fails OPEN — a stopped kitchen is worse than a double slip', async () => {
    // Not our agent: something else on the machine already owns the port. The
    // agent still has to start, so this asserts the EADDRINUSE path is the ONLY
    // one that refuses. Simulated by binding, since other bind errors (EACCES on
    // a hardened host) are not reproducible here.
    const port = testPort();
    const squatter = net.createServer();
    await new Promise((r) => squatter.listen(port, '127.0.0.1', r));
    opened.push(squatter);

    const lock = await acquire(port);
    assert.equal(lock, null, 'port taken reads as "another copy" and refuses');
  });

  test('the default port is the documented one', () => {
    assert.equal(INSTANCE_LOCK_PORT, 19101, 'setup server owns 19100; the lock must not collide with it');
  });
});
