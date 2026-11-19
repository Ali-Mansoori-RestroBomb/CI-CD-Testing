// 9 Teas #15: the app sends the phone's position with an order so the server can
// refuse "photo of the QR, ordered from home". Getting it must never block the
// order: denied, unsupported, or slow all resolve to null and the order goes on.
import { describe, it, expect, vi } from 'vitest';
import { getCustomerLocation } from '../customerLocation.js';

const fix = { coords: { latitude: 19.3066, longitude: 72.8621, accuracy: 24.6 } };

describe('getCustomerLocation', () => {
  it('returns lat, lng and accuracy from the phone', async () => {
    const geo = { getCurrentPosition: (ok) => ok(fix) };
    await expect(getCustomerLocation({ geo })).resolves.toEqual({ lat: 19.3066, lng: 72.8621, accuracy: 24.6 });
  });

  it('returns null when the customer taps "Don\'t allow"', async () => {
    const geo = { getCurrentPosition: (_ok, fail) => fail({ code: 1 }) };
    await expect(getCustomerLocation({ geo })).resolves.toBeNull();
  });

  it('returns null when the browser has no location support', async () => {
    await expect(getCustomerLocation({ geo: undefined })).resolves.toBeNull();
  });

  it('gives up after the time limit instead of hanging the order', async () => {
    vi.useFakeTimers();
    const geo = { getCurrentPosition: () => {} }; // never answers
    const p = getCustomerLocation({ geo, timeoutMs: 8000 });
    vi.advanceTimersByTime(8000);
    await expect(p).resolves.toBeNull();
    vi.useRealTimers();
  });
});
