import { vi, test, expect, beforeEach } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: { local: {
    get: vi.fn(async (k: string[]) => { const o: Record<string, unknown> = {}; for (const key of k) if (key in store) o[key] = store[key]; return o; }),
    set: vi.fn(async (o: Record<string, unknown>) => { Object.assign(store, o); }),
    remove: vi.fn(async (k: string) => { delete store[k]; }),
  }},
  alarms: { create: vi.fn(), onAlarm: { addListener: vi.fn() } },
  runtime: { onMessage: { addListener: vi.fn() }, onInstalled: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() } },
});

import { MSG } from '../../shared/messages';
import { handleMessage } from '../serviceWorker';

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('STATUS_REQUEST returns unpaired when no config', async () => {
  const reply = await handleMessage({ type: MSG.STATUS_REQUEST });
  expect(reply.state).toBe('unpaired');
});

test('EXPORT_CAPTURED enqueues the envelope', async () => {
  const reply = await handleMessage({
    type: MSG.EXPORT_CAPTURED,
    envelope: { entity: 'orders', filename: 'o.csv', mime: 'text/csv', bytesBase64: 'x', capturedAt: 1 },
  });
  expect(reply.queued).toBe(true);
});

test('unknown message returns { ignored: true }', async () => {
  const reply = await handleMessage({ type: 'garbage' } as never);
  expect(reply.ignored).toBe(true);
});
