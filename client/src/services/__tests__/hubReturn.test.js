import { describe, it, expect, vi } from 'vitest';
import {
  cloudReturnTarget, checkCloud, readHubUndrained, createReturnLoop, RETURN_OK_STREAK,
} from '../hubReturn.js';

const BUILT_IN = 'https://app.restrobomb.com/api/v1';

describe('hubReturn — cloudReturnTarget', () => {
  it('derives the dashboard origin and health URL from the build-time API base', () => {
    expect(cloudReturnTarget(BUILT_IN)).toEqual({
      origin: 'https://app.restrobomb.com',
      healthUrl: 'https://app.restrobomb.com/api/v1/health',
    });
  });

  it('refuses a dev build (http / localhost / private) so a developer laptop is never walked somewhere odd', () => {
    expect(cloudReturnTarget('http://localhost:5000/api/v1')).toBeNull();
    expect(cloudReturnTarget('http://192.168.1.5:5000/api/v1')).toBeNull();
    expect(cloudReturnTarget('https://192.168.1.5/api/v1')).toBeNull();
    expect(cloudReturnTarget('https://localhost/api/v1')).toBeNull();
  });

  it('refuses garbage', () => {
    expect(cloudReturnTarget('')).toBeNull();
    expect(cloudReturnTarget(undefined)).toBeNull();
    expect(cloudReturnTarget('not a url')).toBeNull();
  });
});

describe('hubReturn — checkCloud', () => {
  it('is true when the cloud answers at all (opaque no-cors response)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ type: 'opaque' });
    expect(await checkCloud('https://x/api/v1/health', { fetchImpl })).toBe(true);
    // no-cors is what lets an http hub page probe an https cloud that does not list the hub as a CORS origin
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ mode: 'no-cors', cache: 'no-store' });
  });

  it('is false on a network error', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await checkCloud('https://x/api/v1/health', { fetchImpl })).toBe(false);
  });
});

describe('hubReturn — readHubUndrained', () => {
  const okJson = (body) => vi.fn().mockResolvedValue({ ok: true, json: async () => body });

  it('reads the hub count', async () => {
    expect(await readHubUndrained({ fetchImpl: okJson({ undrained: 3 }), origin: 'http://h:7180' })).toBe(3);
  });

  it('returns null when the hub is an older build that does not report it', async () => {
    expect(await readHubUndrained({ fetchImpl: okJson({ ok: true }), origin: 'http://h:7180' })).toBeNull();
  });

  it('returns null when the hub cannot be asked', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('down'));
    expect(await readHubUndrained({ fetchImpl, origin: 'http://h:7180' })).toBeNull();
  });
});

describe('hubReturn — createReturnLoop', () => {
  const target = { origin: 'https://app.restrobomb.com', healthUrl: 'https://app.restrobomb.com/api/v1/health' };
  const make = (over = {}) => {
    const nav = { assign: vi.fn() };
    const loop = createReturnLoop({
      target,
      nav,
      pathname: () => '/spot-map',
      getCart: () => null,
      checkCloud: vi.fn().mockResolvedValue(true),
      readUndrained: vi.fn().mockResolvedValue(0),
      ...over,
    });
    return { nav, loop };
  };

  it('does not move on a single good answer — one blip back to life is not a recovery', async () => {
    const { nav, loop } = make();
    await loop.tick();
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it(`moves after ${RETURN_OK_STREAK} consecutive good answers`, async () => {
    const { nav, loop } = make();
    for (let i = 0; i < RETURN_OK_STREAK; i += 1) await loop.tick();
    expect(nav.assign).toHaveBeenCalledTimes(1);
    expect(nav.assign.mock.calls[0][0]).toBe('https://app.restrobomb.com/spot-map');
  });

  it('a failed answer resets the streak', async () => {
    const results = [true, true, false, true, true];
    const { nav, loop } = make({ checkCloud: vi.fn().mockImplementation(async () => results.shift()) });
    for (let i = 0; i < 5; i += 1) await loop.tick();
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it('waits while the hub still holds undrained orders, then goes once they have drained', async () => {
    const counts = [2, 2, 2, 0];
    const { nav, loop } = make({ readUndrained: vi.fn().mockImplementation(async () => counts.shift() ?? 0) });
    for (let i = 0; i < RETURN_OK_STREAK + 2; i += 1) await loop.tick();
    expect(nav.assign).not.toHaveBeenCalled();
    await loop.tick();
    expect(nav.assign).toHaveBeenCalledTimes(1);
  });

  it('an older hub that cannot report a count does not strand the device', async () => {
    const { nav, loop } = make({ readUndrained: vi.fn().mockResolvedValue(null) });
    for (let i = 0; i < RETURN_OK_STREAK; i += 1) await loop.tick();
    expect(nav.assign).toHaveBeenCalledTimes(1);
  });

  it('carries the in-flight cart back, in the fragment', async () => {
    const { nav, loop } = make({ getCart: () => ({ table: 'T5' }) });
    for (let i = 0; i < RETURN_OK_STREAK; i += 1) await loop.tick();
    expect(nav.assign.mock.calls[0][0]).toContain('https://app.restrobomb.com/spot-map#rbhandoff=');
  });

  it('navigates once, not on every tick after it has decided', async () => {
    const { nav, loop } = make();
    for (let i = 0; i < RETURN_OK_STREAK + 4; i += 1) await loop.tick();
    expect(nav.assign).toHaveBeenCalledTimes(1);
  });

  it('does nothing at all when there is no safe cloud target', async () => {
    const nav = { assign: vi.fn() };
    const loop = createReturnLoop({ target: null, nav, pathname: () => '/', getCart: () => null, checkCloud: vi.fn(), readUndrained: vi.fn() });
    for (let i = 0; i < 5; i += 1) await loop.tick();
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it('a throwing navigation is swallowed and retried next tick, never breaking the page', async () => {
    const nav = { assign: vi.fn().mockImplementationOnce(() => { throw new Error('blocked'); }) };
    const loop = createReturnLoop({ target, nav, pathname: () => '/', getCart: () => null, checkCloud: vi.fn().mockResolvedValue(true), readUndrained: vi.fn().mockResolvedValue(0) });
    for (let i = 0; i < RETURN_OK_STREAK + 1; i += 1) await loop.tick();
    expect(nav.assign).toHaveBeenCalledTimes(2);
  });
});
