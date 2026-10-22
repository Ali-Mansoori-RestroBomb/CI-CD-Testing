// The item sheet calls trackUpsell(...).catch(...) when it shows the "go bigger"
// size nudge. trackUpsell returned undefined, so that .catch threw inside an effect
// and the sheet fell to "Unable to load item details" for every sized dish with
// upsell on (found 2026-10-22 while fixing 9 Teas size pricing).
import { describe, it, expect, vi } from 'vitest';

const { postMock } = vi.hoisted(() => ({ postMock: vi.fn() }));
vi.mock('axios', () => ({
  default: {
    create: () => ({
      get: vi.fn(),
      post: postMock,
      interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
    }),
  },
}));
import { trackUpsell } from '../api.js';

describe('trackUpsell', () => {
  it('returns a promise, so a caller chaining .catch() cannot crash', async () => {
    postMock.mockResolvedValue({ data: {} });
    const r = trackUpsell('R1', { type: 'shown', source: 'size_nudge' });
    expect(typeof r?.catch).toBe('function');
    await r;
  });

  it('never rejects — a failed tracking call must not reach the customer', async () => {
    postMock.mockRejectedValue(new Error('offline'));
    await expect(trackUpsell('R1', { type: 'shown' })).resolves.toBeUndefined();
  });
});
