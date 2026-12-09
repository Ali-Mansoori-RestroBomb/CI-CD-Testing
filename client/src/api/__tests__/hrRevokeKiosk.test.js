/**
 * `deviceId` is whatever the tablet called itself at pairing, and revocation
 * is the spec's only control over a stolen tablet. Carried in a path SEGMENT,
 * a `.`/`..` id is removed by URL normalisation before the request leaves —
 * the DELETE arrives at `/hr/` and 404s, and since `$pull` matches on deviceId
 * and nothing else, that kiosk's token becomes permanent short of DB surgery.
 *
 * THIS FILE USED TO TEST THE WRONG THING. It asserted the string handed to the
 * axios mock — `'/restaurants/r1/hr/kiosks/%2E%2E'` — which sits upstream of
 * the URL parser that defeats it, so it went green over an escape that does
 * nothing (the WHATWG URL Standard counts `%2e%2e` as a double-dot segment
 * just like `..`). Every assertion below now runs the request through a real
 * `new URL(...)`, which is the boundary this is actually about.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { delete: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../axiosInstance.js';
import { revokeKiosk } from '../hr.js';

/** The URL the browser would actually request, parsed. Axios appends its
 *  `params` as a query string; `new URL` then applies exactly the
 *  normalisation a browser applies before the request goes out. */
const requested = () => {
  const [url, config] = axios.delete.mock.calls.at(-1);
  const qs = new URLSearchParams(config?.params ?? {}).toString();
  return new URL(qs ? `${url}?${qs}` : url, 'https://api.test');
};

describe('revokeKiosk', () => {
  beforeEach(() => { axios.delete.mockClear(); });

  // Both, separately: normalisation DROPS a `.` segment and RESOLVES a `..`
  // one upward, so a shape that survives one does not necessarily survive the
  // other.
  for (const bad of ['.', '..']) {
    it(`delivers the dot-segment deviceId "${bad}" intact, through URL normalisation`, async () => {
      await revokeKiosk('r1', bad);
      const u = requested();
      expect(u.pathname).toBe('/restaurants/r1/hr/kiosks');
      expect(u.searchParams.get('deviceId')).toBe(bad);
    });
  }

  it('delivers an ordinary deviceId the same way', async () => {
    await revokeKiosk('r1', 'tab-1');
    const u = requested();
    expect(u.pathname).toBe('/restaurants/r1/hr/kiosks');
    expect(u.searchParams.get('deviceId')).toBe('tab-1');
  });

  // The near-miss the guard must NOT over-reach into: `...` and a trailing
  // dot are ordinary names. They have to arrive byte-for-byte too, or an
  // id like `tab.1.` would revoke the wrong row or nothing at all.
  it('does not mangle an id that merely contains dots', async () => {
    await revokeKiosk('r1', 'tab.1...x.');
    expect(requested().searchParams.get('deviceId')).toBe('tab.1...x.');
  });
});
