// A counter sale carries no table. The device id is the only thing that tells the
// server whether it was rung at the Main counter or the Toy shop, so it has to
// travel on every punch — not just the ones that were queued offline.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const post = vi.fn(() => Promise.resolve({ data: { _id: 'o1' } }));
vi.mock('../axiosInstance.js', () => ({ default: { post: (...a) => post(...a), get: vi.fn(), patch: vi.fn() } }));
vi.mock('../../services/offlineDevice.js', () => ({ getDeviceId: () => 'device-abc' }));

// client/src/api/orders.js does not export `createManualOrder` — the manual punch
// there is `addSpotItem(restaurantId, tableId, item, quantity)`, which POSTs the
// same `/orders/manual` endpoint. Adjusted the import + call; assertions unchanged.
import { addSpotItem } from '../orders.js';

beforeEach(() => post.mockClear());

describe('a punch identifies the device that rang it', () => {
  it('sends a top-level deviceId', async () => {
    await addSpotItem('r1', 't1', { menuItemId: 'm1', price: 10 });
    const [, body] = post.mock.calls[0];
    expect(body.deviceId).toBe('device-abc');
  });

  it('does not put it in the _offline envelope', async () => {
    // `_offline` means "this was replayed". Overloading it would make it mean two
    // things, and the replay path already reads it. This test makes its own call
    // (rather than reusing the previous test's mock state, which `beforeEach`
    // clears) so it actually exercises the assertion: if `deviceId` were nested
    // inside an `_offline` object instead of top-level, `body.deviceId` below
    // would be undefined and this test would fail.
    await addSpotItem('r1', 't1', { menuItemId: 'm1', price: 10 });
    const [, body] = post.mock.calls[0];
    expect(body.deviceId).toBe('device-abc');
    expect(body._offline).toBeUndefined();
  });
});
