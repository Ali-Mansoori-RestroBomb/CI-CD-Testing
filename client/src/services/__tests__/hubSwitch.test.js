import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  buildHandoffUrl, readHandoff, switchToHub, clearHubFailure, isSafeHubUrl, HUB_FAILED_KEY,
} from '../hubSwitch.js';

describe('hubSwitch — buildHandoffUrl', () => {
  it('carries the cart in the fragment, never the query string', () => {
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', { table: 'T5' });
    expect(url.startsWith('http://192.168.0.10:7180/spot-map#rbhandoff=')).toBe(true);
    expect(url).not.toContain('?');
  });

  it('round-trips the cart', () => {
    const cart = { table: 'T5', items: [{ n: 'Masala Dosa', q: 2 }] };
    const url = buildHandoffUrl('http://h:7180', '/spot-map', cart);
    window.location.hash = url.slice(url.indexOf('#'));
    expect(readHandoff()).toEqual(cart);
  });

  it('omits the fragment entirely when there is no cart', () => {
    expect(buildHandoffUrl('http://h:7180', '/spot-map', null)).toBe('http://h:7180/spot-map');
  });

  it('drops a cart too large to survive a URL rather than truncating it', () => {
    const huge = { items: Array.from({ length: 5000 }, (_, i) => ({ n: `Dish ${i}`, q: 1 })) };
    const url = buildHandoffUrl('http://h:7180', '/spot-map', huge);
    expect(url).toBe('http://h:7180/spot-map');
  });

  it('readHandoff returns null on rubbish instead of throwing', () => {
    window.location.hash = '#rbhandoff=not-base64!!';
    expect(readHandoff()).toBeNull();
    window.location.hash = '';
    expect(readHandoff()).toBeNull();
  });
});

describe('hubSwitch — switchToHub', () => {
  // A real private address: isSafeHubUrl only accepts a dotted quad in a private
  // range, so a placeholder hostname would be refused and every test below would
  // pass for the wrong reason.
  const HUB = 'http://192.168.0.10:7180';

  beforeEach(() => { localStorage.clear(); });

  it('navigates with assign, never replace, so Back still escapes a dead hub', () => {
    const nav = { assign: vi.fn(), replace: vi.fn() };
    expect(switchToHub({ hubUrl: HUB, pathname: '/spot-map', cart: null, nav })).toBe(true);
    expect(nav.assign).toHaveBeenCalledOnce();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('stamps the attempt before leaving, so a failed jump is not retried immediately', () => {
    switchToHub({ hubUrl: HUB, pathname: '/', cart: null, nav: { assign: vi.fn() } });
    expect(Number(localStorage.getItem(HUB_FAILED_KEY))).toBeGreaterThan(0);
  });

  it('refuses to switch again within the cooldown', () => {
    const nav = { assign: vi.fn() };
    localStorage.setItem(HUB_FAILED_KEY, String(Date.now()));
    const res = switchToHub({ hubUrl: HUB, pathname: '/', cart: null, nav });
    expect(res).toBe(false);
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it('clearHubFailure re-arms switching', () => {
    localStorage.setItem(HUB_FAILED_KEY, String(Date.now()));
    clearHubFailure();
    const nav = { assign: vi.fn() };
    expect(switchToHub({ hubUrl: HUB, pathname: '/', cart: null, nav })).toBe(true);
  });

  it('refuses a hubUrl that is not a plain http LAN address', () => {
    const nav = { assign: vi.fn() };
    for (const bad of ['javascript:alert(1)', 'https://evil.com', '//evil.com', 'http://evil.com:7180']) {
      localStorage.clear();
      expect(switchToHub({ hubUrl: bad, pathname: '/', cart: null, nav })).toBe(false);
    }
    expect(nav.assign).not.toHaveBeenCalled();
  });

  // isSafeHubUrl checks shape AND range: a leading-zero octet like "010" can be read
  // as octal by a browser's URL parser and resolve to a different host than the one
  // that was validated, and "999" is simply not a valid octet. Both must be refused
  // even though they match a looser "up to 3 digits" shape check.
  it('refuses a leading-zero octet even though it looks like a private address', () => {
    const nav = { assign: vi.fn() };
    expect(isSafeHubUrl('http://192.168.010.1:7180')).toBe(false);
    expect(switchToHub({ hubUrl: 'http://192.168.010.1:7180', pathname: '/', cart: null, nav })).toBe(false);
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it('refuses an out-of-range octet even though it looks like a private address', () => {
    const nav = { assign: vi.fn() };
    expect(isSafeHubUrl('http://192.168.999.1:7180')).toBe(false);
    expect(switchToHub({ hubUrl: 'http://192.168.999.1:7180', pathname: '/', cart: null, nav })).toBe(false);
    expect(nav.assign).not.toHaveBeenCalled();
  });

  // The port group used to be validated by digit COUNT (\d{2,5}), not by numeric
  // range — so "99999" and "65536" (5 digits, same shape as a real port) passed,
  // even though neither is a valid TCP port, and a browser's URL parser throws on
  // them. A real numeric bound is the only thing that tells "65535" (valid) apart
  // from "99999" (not) or "65536" (one past the top of the range).
  it('accepts a port at the edges of the valid TCP range', () => {
    expect(isSafeHubUrl('http://192.168.0.10:80')).toBe(true);
    expect(isSafeHubUrl('http://192.168.0.10:65535')).toBe(true);
  });

  it('refuses a port outside the valid TCP range even though it matches a digit-count shape', () => {
    const nav = { assign: vi.fn() };
    expect(isSafeHubUrl('http://192.168.0.10:99999')).toBe(false);
    expect(isSafeHubUrl('http://192.168.0.10:65536')).toBe(false);
    expect(switchToHub({ hubUrl: 'http://192.168.0.10:99999', pathname: '/', cart: null, nav })).toBe(false);
    expect(switchToHub({ hubUrl: 'http://192.168.0.10:65536', pathname: '/', cart: null, nav })).toBe(false);
    expect(nav.assign).not.toHaveBeenCalled();
  });

  // Belt and braces beyond isSafeHubUrl: location.assign can still throw for reasons
  // outside our control, and this call sits on the offline-detection path, so it
  // must not be allowed to propagate out of switchToHub.
  it('returns false instead of throwing when nav.assign itself throws', () => {
    const nav = { assign: vi.fn(() => { throw new DOMException('blocked', 'SecurityError'); }) };
    let result;
    expect(() => { result = switchToHub({ hubUrl: HUB, pathname: '/', cart: null, nav }); }).not.toThrow();
    expect(result).toBe(false);
    expect(nav.assign).toHaveBeenCalledOnce();
  });
});
