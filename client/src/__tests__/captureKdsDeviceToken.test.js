/**
 * The Android TV hands its device token to the web app on `?kdsToken=`
 * (print-agent-android/tv-kds — KdsActivity builds that URL).
 *
 * What these lock down is the half that matters for a token in a URL: it comes
 * out of the address bar immediately, and nothing else about the URL changes on
 * the way.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { captureKdsDeviceToken } from '../App.jsx';

const KEY = 'rb-kds-device-token';

function fakeStorage() {
  const map = new Map();
  return {
    setItem: (k, v) => map.set(k, v),
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    map,
  };
}

describe('captureKdsDeviceToken', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('stores the token the TV sent and strips it from the URL', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    const storage = fakeStorage();

    const token = captureKdsDeviceToken(
      { search: '?kdsToken=tok-1', pathname: '/kitchen', hash: '' },
      storage,
    );

    expect(token).toBe('tok-1');
    expect(storage.getItem(KEY)).toBe('tok-1');
    expect(replaceState).toHaveBeenCalledWith({}, '', '/kitchen');
  });

  it('leaves every other query parameter alone', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

    captureKdsDeviceToken(
      { search: '?view=rail&kdsToken=tok-1&station=grill', pathname: '/kitchen', hash: '#top' },
      fakeStorage(),
    );

    expect(replaceState).toHaveBeenCalledWith({}, '', '/kitchen?view=rail&station=grill#top');
  });

  it('does nothing at all on a normal staff visit', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    const storage = fakeStorage();

    const token = captureKdsDeviceToken({ search: '?view=rail', pathname: '/kitchen', hash: '' }, storage);

    expect(token).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('still strips the token when storage refuses the write', () => {
    // Private mode / storage full. The TV re-sends the token on its next launch,
    // so the important half is that it does not stay in the URL.
    const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    const throwing = { setItem: () => { throw new Error('QuotaExceeded'); } };

    const token = captureKdsDeviceToken({ search: '?kdsToken=tok-1', pathname: '/kitchen', hash: '' }, throwing);

    expect(token).toBe('tok-1');
    expect(replaceState).toHaveBeenCalledWith({}, '', '/kitchen');
  });
});
