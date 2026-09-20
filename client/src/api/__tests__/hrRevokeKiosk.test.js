/**
 * `deviceId` reaches this URL as a path SEGMENT, straight from whatever the
 * tablet called itself at pairing. Interpolated raw, a `.`/`..` id is removed
 * by URL normalisation before the request leaves the browser — the DELETE
 * arrives at `/hr/` and 404s, and since `$pull` matches on deviceId and
 * nothing else, that kiosk's token becomes permanent short of DB surgery.
 * Revocation is the spec's only control over a stolen tablet.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { delete: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../axiosInstance.js';
import { revokeKiosk } from '../hr.js';

describe('revokeKiosk', () => {
  beforeEach(() => { axios.delete.mockClear(); });

  it('percent-encodes a dot-segment deviceId so the request reaches the route', async () => {
    await revokeKiosk('r1', '..');
    expect(axios.delete).toHaveBeenCalledWith('/restaurants/r1/hr/kiosks/%2E%2E');
  });

  it('leaves an ordinary deviceId readable', async () => {
    await revokeKiosk('r1', 'tab-1');
    expect(axios.delete).toHaveBeenCalledWith('/restaurants/r1/hr/kiosks/tab-1');
  });
});
