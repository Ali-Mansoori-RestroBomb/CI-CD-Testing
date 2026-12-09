import { vi, test, expect, beforeEach } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: {
    local: {
      get: vi.fn(async (keys: string[]) => {
        const out: Record<string, unknown> = {};
        for (const k of keys) if (k in store) out[k] = store[k];
        return out;
      }),
      set: vi.fn(async (obj: Record<string, unknown>) => { Object.assign(store, obj); }),
      remove: vi.fn(async (k: string) => { delete store[k]; }),
    },
  },
});

import { saveConfig, loadConfig, clearConfig, isPaired } from '../auth';

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('loadConfig returns null when unpaired', async () => {
  expect(await loadConfig()).toBeNull();
  expect(await isPaired()).toBe(false);
});

test('saveConfig then loadConfig round-trips', async () => {
  await saveConfig({ token: 't', serverUrl: 'https://api.x', agentId: 'a', pairedAt: 123 });
  const cfg = await loadConfig();
  expect(cfg?.token).toBe('t');
  expect(await isPaired()).toBe(true);
});

test('clearConfig removes the config', async () => {
  await saveConfig({ token: 't', serverUrl: 'https://api.x', agentId: 'a', pairedAt: 123 });
  await clearConfig();
  expect(await loadConfig()).toBeNull();
});
