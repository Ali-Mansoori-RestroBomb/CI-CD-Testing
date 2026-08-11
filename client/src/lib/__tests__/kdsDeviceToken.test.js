/**
 * The Android TV hands its device token to the web app on `?kdsToken=`
 * (print-agent-android/tv-kds — BoardUrl.kt builds that URL).
 *
 * What these lock down is the half that matters for a credential in a URL: it
 * is only accepted on the one route the TV actually opens, and it comes out of
 * the address bar immediately.
 */
import { describe, it, expect } from 'vitest';
import { captureKdsDeviceToken, KDS_DEVICE_TOKEN_KEY } from '../kdsDeviceToken.js';

function fakeStorage() {
  const map = new Map();
  return {
    setItem: (k, v) => map.set(k, v),
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    map,
  };
}

/** Records replaceState instead of mutating the real history. */
function fakeHistory() {
  const calls = [];
  return { replaceState: (...args) => calls.push(args), calls };
}

function run({ pathname = '/kitchen', search = '', hash = '' } = {}) {
  const storage = fakeStorage();
  const history = fakeHistory();
  const token = captureKdsDeviceToken({ location: { pathname, search, hash }, storage, history });
  return { token, storage, history };
}

describe('captureKdsDeviceToken', () => {
  it('stores the token the TV sent and strips it from the URL', () => {
    const { token, storage, history } = run({ search: '?kdsToken=tok-1' });

    expect(token).toBe('tok-1');
    expect(storage.getItem(KDS_DEVICE_TOKEN_KEY)).toBe('tok-1');
    expect(history.calls).toEqual([[{}, '', '/kitchen']]);
  });

  // The token legitimately arrives on exactly one route, from the TWA. Accepting it
  // anywhere else means https://app.restrobomb.com/login?kdsToken=<attacker-value>
  // writes an attacker-chosen credential into a staff member's localStorage — inert
  // today, a token-fixation vector the moment axiosInstance sends it as a Bearer.
  it.each([
    ['/login'],
    ['/dashboard'],
    ['/'],
    ['/kitchen/settings'],
    ['/superadmin/login'],
  ])('refuses a token arriving on %s', (pathname) => {
    const { token, storage, history } = run({ pathname, search: '?kdsToken=attacker-value' });

    expect(token).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(history.calls).toEqual([]);
  });

  it('keeps the other query parameters and the hash', () => {
    const { history } = run({ search: '?view=rail&kdsToken=tok-1&station=grill', hash: '#top' });

    expect(history.calls).toEqual([[{}, '', '/kitchen?view=rail&station=grill#top']]);
  });

  it('re-serialises the surviving query string rather than preserving it byte for byte', () => {
    // URLSearchParams.toString() normalises: `a[]=1` percent-encodes and a bare
    // `flag` gains `=`. Pinned here rather than left as a surprise — the KDS reads
    // its params through URLSearchParams too, so the normalised form is equivalent
    // for every consumer we have.
    const { history } = run({ search: '?a[]=1&flag&kdsToken=tok-1' });

    expect(history.calls).toEqual([[{}, '', '/kitchen?a%5B%5D=1&flag=']]);
  });

  it('does nothing at all on a normal staff visit to the board', () => {
    const { token, storage, history } = run({ search: '?view=rail' });

    expect(token).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(history.calls).toEqual([]);
  });

  it('still strips the token when storage refuses the write', () => {
    // Private mode / storage full. The TV re-sends the token on its next launch,
    // so the important half is that it does not stay in the URL.
    const history = fakeHistory();
    const throwing = { setItem: () => { throw new Error('QuotaExceeded'); } };

    const token = captureKdsDeviceToken({
      location: { pathname: '/kitchen', search: '?kdsToken=tok-1', hash: '' },
      storage: throwing,
      history,
    });

    expect(token).toBe('tok-1');
    expect(history.calls).toEqual([[{}, '', '/kitchen']]);
  });
});
