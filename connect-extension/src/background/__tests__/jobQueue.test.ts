import { vi, test, expect, beforeEach } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: { local: {
    get: vi.fn(async (k: string[]) => { const o: Record<string, unknown> = {}; for (const key of k) if (key in store) o[key] = store[key]; return o; }),
    set: vi.fn(async (o: Record<string, unknown>) => { Object.assign(store, o); }),
  }},
});

import { enqueue, drainOnce, peekQueue } from '../jobQueue';

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('enqueue persists envelopes', async () => {
  await enqueue([{ entity: 'orders', filename: 'o.csv', mime: 'text/csv', bytesBase64: 'x', capturedAt: 1 }]);
  const q = await peekQueue();
  expect(q.length).toBe(1);
});

test('drainOnce calls the uploader with queued envelopes and clears on success', async () => {
  await enqueue([{ entity: 'orders', filename: 'o.csv', mime: 'text/csv', bytesBase64: 'x', capturedAt: 1 }]);
  const uploader = vi.fn().mockResolvedValue({ importId: 'imp1', status: 'parsing' });
  const result = await drainOnce(uploader);
  expect(uploader).toHaveBeenCalledTimes(1);
  expect(result?.importId).toBe('imp1');
  expect((await peekQueue()).length).toBe(0);
});

test('drainOnce keeps the queue on uploader failure', async () => {
  await enqueue([{ entity: 'orders', filename: 'o.csv', mime: 'text/csv', bytesBase64: 'x', capturedAt: 1 }]);
  const uploader = vi.fn().mockRejectedValue(new Error('network'));
  await expect(drainOnce(uploader)).rejects.toThrow('network');
  expect((await peekQueue()).length).toBe(1);
});

test('drainOnce with empty queue returns null without calling uploader', async () => {
  const uploader = vi.fn();
  expect(await drainOnce(uploader)).toBeNull();
  expect(uploader).not.toHaveBeenCalled();
});
