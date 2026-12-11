/**
 * The Android TV hands its device token to the web app on `#kdsToken=`
 * (print-agent-android/tv-kds — BoardUrl.kt builds that URL).
 *
 * What these lock down is the half that matters for a credential in a URL: it
 * arrives in the FRAGMENT, which a browser never puts on the wire, so it cannot
 * reach an access log; it is only accepted on the one route the TV actually
 * opens; and it comes out of the address bar immediately.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  captureKdsDeviceToken,
  clearKdsDeviceToken,
  readKdsDeviceToken,
  KDS_DEVICE_TOKEN_KEY,
} from '../kdsDeviceToken.js';

// A successful capture primes the module's memo of the stored token. These tests
// capture into fake storages, so drop it rather than leave it pointing at one.
afterEach(() => clearKdsDeviceToken());

function fakeStorage() {
  const map = new Map();
  return {
    setItem: (k, v) => map.set(k, v),
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    removeItem: (k) => map.delete(k),
    map,
  };
}

/** Records replaceState instead of mutating the real history. */
function fakeHistory() {
  const calls = [];
  return { replaceState: (...args) => calls.push(args), calls };
}

function run({ pathname = '/kitchen', search = '', hash = '', user = null } = {}) {
  const storage = fakeStorage();
  const history = fakeHistory();
  const token = captureKdsDeviceToken({ location: { pathname, search, hash }, storage, history, user });
  return { token, storage, history };
}

describe('captureKdsDeviceToken', () => {
  it('stores the token the TV sent and strips it from the URL', () => {
    const { token, storage, history } = run({ hash: '#kdsToken=tok-1' });

    expect(token).toBe('tok-1');
    expect(storage.getItem(KDS_DEVICE_TOKEN_KEY)).toBe('tok-1');
    expect(history.calls).toEqual([[{}, '', '/kitchen']]);
  });

  /**
   * The reason the hand-off is a fragment and not a query string. nginx's default
   * `combined` format logs `$request` (the URI with its query) and
   * `$http_referer`, so a `?kdsToken=` would be written to the access log once for
   * the document and again for every sub-resource fetched before the service
   * worker installs. The token has no expiry — revocation is its only control — so
   * a plaintext copy in a log is a durable second key. A fragment never leaves the
   * browser, so there is nothing to log.
   */
  it('ignores a token in the query string — that channel reaches the access log', () => {
    const { token, storage, history } = run({ search: '?kdsToken=tok-1' });

    expect(token).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(history.calls).toEqual([]);
  });

  // The token legitimately arrives on exactly one route, from the TWA. Accepting it
  // anywhere else means https://app.restrobomb.com/login#kdsToken=<attacker-value>
  // writes an attacker-chosen credential into a staff member's localStorage — inert
  // today, a token-fixation vector the moment axiosInstance sends it as a Bearer.
  it.each([
    ['/login'],
    ['/dashboard'],
    ['/'],
    ['/kitchen/settings'],
    ['/superadmin/login'],
  ])('refuses a token arriving on %s', (pathname) => {
    const { token, storage, history } = run({ pathname, hash: '#kdsToken=attacker-value' });

    expect(token).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(history.calls).toEqual([]);
  });

  /**
   * A TV has no user, ever. Somebody with a session on /kitchen#kdsToken=… is a
   * staff member who followed a link — and storing it would pin their browser to
   * the device path the moment they logged out: every owner route redirecting to
   * the board instead of to /login, with no way back short of clearing storage.
   */
  it('refuses a token while somebody is logged in, even on the board', () => {
    const { token, storage, history } = run({
      hash: '#kdsToken=attacker-value',
      user: { id: 'u1', role: 'owner', restaurantId: 'r-9' },
    });

    expect(token).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(history.calls).toEqual([]);
  });

  it('keeps the query string and the rest of the fragment', () => {
    const { history } = run({ search: '?view=rail', hash: '#station=grill&kdsToken=tok-1&panel=open' });

    expect(history.calls).toEqual([[{}, '', '/kitchen?view=rail#station=grill&panel=open']]);
  });

  it('re-serialises the surviving fragment rather than preserving it byte for byte', () => {
    // URLSearchParams.toString() normalises: `a[]=1` percent-encodes and a bare
    // `flag` gains `=`. Pinned here rather than left as a surprise — the board is a
    // BrowserRouter with no hash routing, so nothing we ship reads the fragment at
    // all, and the TV only ever sends kdsToken.
    const { history } = run({ hash: '#a[]=1&flag&kdsToken=tok-1' });

    expect(history.calls).toEqual([[{}, '', '/kitchen#a%5B%5D=1&flag=']]);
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
      location: { pathname: '/kitchen', search: '', hash: '#kdsToken=tok-1' },
      storage: throwing,
      history,
    });

    expect(token).toBe('tok-1');
    expect(history.calls).toEqual([[{}, '', '/kitchen']]);
  });
});

describe('clearKdsDeviceToken', () => {
  it('forgets the token', () => {
    const storage = fakeStorage();
    captureKdsDeviceToken({
      location: { pathname: '/kitchen', search: '', hash: '#kdsToken=tok-1' },
      storage,
      history: fakeHistory(),
    });

    clearKdsDeviceToken(storage);

    expect(storage.getItem(KDS_DEVICE_TOKEN_KEY)).toBeNull();
    expect(readKdsDeviceToken(storage)).toBeNull();
  });

  /**
   * The revoked-token loop. `removeItem` can throw — private mode is the case this
   * function already guards for — and if the memo were left at "not read yet", the
   * next read would go back to a storage that still holds the token. The browser
   * would then be back on the device path with a credential the server has already
   * revoked: bootstrap 401 → clear → resurrect → 401, with nothing to break the
   * cycle but somebody walking to the TV.
   */
  it('does not resurrect the token when storage refuses to remove it', () => {
    const storage = fakeStorage();
    captureKdsDeviceToken({
      location: { pathname: '/kitchen', search: '', hash: '#kdsToken=tok-1' },
      storage,
      history: fakeHistory(),
    });
    storage.removeItem = () => { throw new Error('SecurityError'); };

    clearKdsDeviceToken(storage);

    // Storage still has it — that write is the one we could not undo — but this
    // browser must never spend it again.
    expect(storage.getItem(KDS_DEVICE_TOKEN_KEY)).toBe('tok-1');
    expect(readKdsDeviceToken(storage)).toBeNull();
  });
});
