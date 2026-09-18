import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const BUILT_IN = 'https://api.restrobomb.com/api/v1';

/** Fresh module each time — the marker is read once at load, which is the whole point. */
async function loadWith(marker) {
  if (marker === undefined) delete window.__RB_HUB__;
  else window.__RB_HUB__ = marker;
  vi.resetModules();
  return import('../hubOrigin.js');
}

describe('hubOrigin', () => {
  afterEach(() => { delete window.__RB_HUB__; });

  it('uses the built-in cloud base URL when there is no marker', async () => {
    const m = await loadWith(undefined);
    expect(m.isHubOrigin()).toBe(false);
    expect(m.apiBaseUrl(BUILT_IN)).toBe(BUILT_IN);
    expect(m.socketUrl(BUILT_IN)).toBe('https://api.restrobomb.com');
  });

  it('points at the current origin when the hub stamped the page', async () => {
    const m = await loadWith({ hub: true, hubId: 'h-1', bundleVersion: 'v9' });
    expect(m.isHubOrigin()).toBe(true);
    expect(m.apiBaseUrl(BUILT_IN)).toBe(`${window.location.origin}/api/v1`);
    expect(m.socketUrl(BUILT_IN)).toBe(window.location.origin);
    expect(m.hubInfo().bundleVersion).toBe('v9');
  });

  it('a marker without hub:true is ignored', async () => {
    const m = await loadWith({ hubId: 'h-1' });
    expect(m.isHubOrigin()).toBe(false);
    expect(m.apiBaseUrl(BUILT_IN)).toBe(BUILT_IN);
  });

  it('a non-object marker is ignored rather than throwing', async () => {
    for (const junk of ['yes', 0, null, []]) {
      const m = await loadWith(junk);
      expect(m.isHubOrigin()).toBe(false);
    }
  });
});
