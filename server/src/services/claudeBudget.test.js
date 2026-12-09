// Fix round 1 / Fix B: checkAndIncrement's global daily cap must not become
// per-process under server/cluster.js. This file sets CLAUDE_DAILY_MAX_CALLS
// before the very first import of claudeBudget.js, because DAILY_MAX is
// computed once at module load from that env var.
//
// There is no live Redis in this environment (and none assumed in CI), so
// the Redis branch is exercised through `_setRedisClientForTests` — a
// test-only seam added alongside the existing `_closeRedisForTests`, since
// checkAndIncrementBudget (the sibling this mirrors) had no seam of its own
// to reuse.
//
// The in-memory-fallback test also goes through that seam, passing `null`,
// rather than letting a real connection attempt run against a Redis that
// isn't there: node-redis's default reconnectStrategy retries forever on
// ECONNREFUSED instead of rejecting, so an actual unreachable-Redis attempt
// hangs rather than failing fast (confirmed by hand against this
// environment). `null` forces the same fallback branch deterministically.

process.env.CLAUDE_DAILY_MAX_CALLS = '2';

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

const { checkAndIncrement, _setRedisClientForTests, _closeRedisForTests } =
  await import('./claudeBudget.js');

describe('checkAndIncrement', () => {
  test('in-memory fallback: allows up to the cap, then refuses', async () => {
    _setRedisClientForTests(null);
    const results = [await checkAndIncrement(), await checkAndIncrement(), await checkAndIncrement()];
    assert.deepEqual(results, [true, true, false], 'cap is 2: two allowed, the third refused');
  });

  test('Redis branch: counts in Redis, expires once, decrements on refusal', async () => {
    const store = new Map();
    const calls = { incr: 0, expire: 0, decr: 0 };
    const fakeRedis = {
      async incr(key) {
        calls.incr += 1;
        const v = (store.get(key) ?? 0) + 1;
        store.set(key, v);
        return v;
      },
      async expire(key) {
        calls.expire += 1;
      },
      async decr(key) {
        calls.decr += 1;
        const v = (store.get(key) ?? 0) - 1;
        store.set(key, v);
        return v;
      },
    };
    _setRedisClientForTests(fakeRedis);

    try {
      const results = [await checkAndIncrement(), await checkAndIncrement(), await checkAndIncrement()];
      assert.deepEqual(results, [true, true, false], 'cap is 2: two allowed, the third refused, via Redis');
      assert.equal(calls.expire, 1, 'the TTL is set once, on the first call of the day');
      assert.equal(calls.decr, 1, 'a refusal gives back the increment it just took');
    } finally {
      await _closeRedisForTests();
    }
  });
});
