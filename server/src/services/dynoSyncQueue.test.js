import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from './dynoSyncQueue.js';

describe('dynoSyncQueue', () => {
  it('runs a job and calls the handler once on success', async () => {
    const handler = mock.fn(async () => ({ ok: true }));
    const q = createQueue({ handler, backoffMs: [10, 20, 30] });
    await q.enqueue({ id: 'a', type: 'test' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 1);
  });

  it('retries on 5xx and succeeds on second attempt', async () => {
    let attempts = 0;
    const handler = mock.fn(async () => {
      attempts++;
      if (attempts === 1) return { ok: false, status: 500 };
      return { ok: true };
    });
    const q = createQueue({ handler, backoffMs: [1, 1, 1] });
    await q.enqueue({ id: 'b' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 2);
  });

  it('does not retry on 4xx — fails fast', async () => {
    const handler = mock.fn(async () => ({ ok: false, status: 400 }));
    const onFailure = mock.fn();
    const q = createQueue({ handler, backoffMs: [1, 1, 1], onFailure });
    await q.enqueue({ id: 'c' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 1);
    assert.equal(onFailure.mock.callCount(), 1);
    assert.equal(onFailure.mock.calls[0].arguments[0].id, 'c');
  });

  it('gives up after 3 5xx attempts and calls onFailure', async () => {
    const handler = mock.fn(async () => ({ ok: false, status: 503 }));
    const onFailure = mock.fn();
    const q = createQueue({ handler, backoffMs: [1, 1, 1], onFailure });
    await q.enqueue({ id: 'd' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 3);
    assert.equal(onFailure.mock.callCount(), 1);
  });

  it('retries when the handler throws, and fails as max_retries', async () => {
    const handler = mock.fn(async () => { throw new Error('ECONNRESET'); });
    const onFailure = mock.fn();
    const q = createQueue({ handler, backoffMs: [1, 1, 1], onFailure });
    await q.enqueue({ id: 'e' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 3);
    assert.equal(onFailure.mock.callCount(), 1);
    assert.equal(onFailure.mock.calls[0].arguments[1].reason, 'max_retries');
    assert.match(onFailure.mock.calls[0].arguments[1].error, /ECONNRESET/);
  });

  it('processes multiple queued jobs in FIFO order', async () => {
    const processed = [];
    const handler = mock.fn(async (job) => { processed.push(job.id); return { ok: true }; });
    const q = createQueue({ handler, backoffMs: [1, 1, 1] });
    await q.enqueue({ id: 'f1' });
    await q.enqueue({ id: 'f2' });
    await q.enqueue({ id: 'f3' });
    await q.drain();
    assert.deepEqual(processed, ['f1', 'f2', 'f3']);
  });
});
