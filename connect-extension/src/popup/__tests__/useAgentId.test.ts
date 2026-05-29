import { vi, test, expect, beforeEach } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: { local: {
    get: vi.fn(async (k: string[]) => { const o: Record<string, unknown> = {}; for (const key of k) if (key in store) o[key] = store[key]; return o; }),
    set: vi.fn(async (o: Record<string, unknown>) => { Object.assign(store, o); }),
  }},
});
vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-1111-1111-111111111111' });

import { getOrCreateAgentId } from '../useAgentId';

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('generates and persists an agentId on first call', async () => {
  const id = await getOrCreateAgentId();
  expect(id).toBe('11111111-1111-1111-1111-111111111111');
});

test('returns the same agentId on subsequent calls', async () => {
  const a = await getOrCreateAgentId();
  const b = await getOrCreateAgentId();
  expect(a).toBe(b);
});
