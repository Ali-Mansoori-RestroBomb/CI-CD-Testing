import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildHandoffUrl, readHandoff, switchToHub, clearHubFailure, isSafeHubUrl, HUB_FAILED_KEY,
  HUB_URL_KEY, hubHandoffUrl, installHubHandoffBridge, HUB_HANDOFF_BRIDGE,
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

  it('refuses a cart old enough to have been punched already', () => {
    // The money case, not a tidiness case. The Android shell keeps the handoff URL
    // it last polled for and uses it whenever a switch happens; if the cart was
    // rung up and cleared in between, restoring it sends the same order to the hub
    // a second time — charged twice, cooked twice.
    const cart = { surface: 'take-order', items: [{ n: 'Undhiyu', q: 2 }] };
    const t0 = 1_000_000_000_000;
    const url = buildHandoffUrl('http://h:7180', '/take-order', cart, t0);
    window.location.hash = url.slice(url.indexOf('#'));

    expect(readHandoff(t0 + 5_000)).toEqual(cart);        // a real failover
    expect(readHandoff(t0 + 5 * 60_000)).toBeNull();      // a later relaunch
  });

  it('refuses a handoff with no timestamp at all', () => {
    // Unverifiable freshness gets the safe answer. A fragment from an older build,
    // or one someone pasted, cannot be shown not to be a duplicate.
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify({ surface: 'qsr-pos', items: [] }))));
    window.location.hash = `#rbhandoff=${encoded}`;
    expect(readHandoff()).toBeNull();
  });

  it('does not leak the timestamp into restored cart state', () => {
    const cart = { surface: 'qsr-pos', items: [] };
    const url = buildHandoffUrl('http://h:7180', '/qsr-pos', cart, 1_000);
    window.location.hash = url.slice(url.indexOf('#'));
    expect(readHandoff(1_500)).not.toHaveProperty('_rbts');
  });

  it('tolerates a tablet whose clock runs slightly fast', () => {
    // Cheap tablets drift. A stamp a little in the future is skew, not a forgery,
    // and refusing it would lose a real cart.
    const cart = { surface: 'qsr-pos', items: [{ n: 'Chai', q: 1 }] };
    const url = buildHandoffUrl('http://h:7180', '/qsr-pos', cart, 1_000_000_030_000);
    window.location.hash = url.slice(url.indexOf('#'));
    expect(readHandoff(1_000_000_000_000)).toEqual(cart);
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

/**
 * The bridge the Android POS shell reads (print-agent-android/pos-shell).
 *
 * The shell is a WebView with no URL bar. When the cloud page fails to load it has
 * to know where the hub is WITHOUT building an address itself — so this function is
 * the one place that answers "where would you jump, right now, and with what?", and
 * the shell only ever remembers the string it returns.
 *
 * Everything here is about that contract holding under conditions the shell cannot
 * see: no hub designated, junk in storage, storage that throws, a cart getter that
 * throws. Every one of them must be a null, never an exception — an exception out
 * of evaluateJavascript reaches the shell as a bare "null" string anyway, so a throw
 * would be indistinguishable from "no hub" while also breaking the page it ran on.
 */
describe('hubSwitch — the Android shell bridge', () => {
  const HUB = 'http://192.168.0.10:7180';

  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { delete window[HUB_HANDOFF_BRIDGE]; });

  const loc = (pathname) => ({ pathname });

  it('returns null when no hub has ever been designated', () => {
    expect(hubHandoffUrl({ loc: loc('/spot-map') })).toBeNull();
  });

  it('returns null when the cached hub address is not a private http address', () => {
    // isSafeHubUrl is the gate. Anything looser here would hand the shell an address
    // it is then asked to navigate to, natively, outside the browser's own checks.
    for (const bad of ['https://evil.com', 'http://evil.com:7180', 'javascript:alert(1)', '//evil.com', '']) {
      localStorage.setItem(HUB_URL_KEY, bad);
      expect(hubHandoffUrl({ loc: loc('/spot-map') })).toBeNull();
    }
  });

  it('returns the handoff url for the current path when a hub is designated', () => {
    localStorage.setItem(HUB_URL_KEY, HUB);
    expect(hubHandoffUrl({ loc: loc('/spot-map') })).toBe('http://192.168.0.10:7180/spot-map');
  });

  it('carries the in-flight cart, in the fragment, exactly as buildHandoffUrl would', () => {
    localStorage.setItem(HUB_URL_KEY, HUB);
    const cart = { surface: 'qsr-pos', items: [{ n: 'Masala Dosa', q: 2 }] };
    const url = hubHandoffUrl({ loc: loc('/qsr-pos'), getCart: () => cart });
    // Not "contains #rbhandoff": byte-identical to the format's own output, so this
    // fails the day the bridge and the format stop agreeing.
    expect(url).toBe(buildHandoffUrl(HUB, '/qsr-pos', cart));
    expect(url).toContain('#rbhandoff=');
  });

  it('returns null rather than throwing when localStorage itself throws', () => {
    // A tablet with site data blocked, or a WebView whose storage is not ready yet.
    const storage = { getItem: () => { throw new DOMException('denied', 'SecurityError'); } };
    let result;
    expect(() => { result = hubHandoffUrl({ loc: loc('/'), storage }); }).not.toThrow();
    expect(result).toBeNull();
  });

  it('returns null rather than throwing when the cart getter throws', () => {
    localStorage.setItem(HUB_URL_KEY, HUB);
    let result;
    expect(() => {
      result = hubHandoffUrl({ loc: loc('/'), getCart: () => { throw new Error('store not ready'); } });
    }).not.toThrow();
    expect(result).toBeNull();
  });

  it('is safe on a page that has no cart at all', () => {
    localStorage.setItem(HUB_URL_KEY, HUB);
    expect(hubHandoffUrl({ loc: loc('/reports/master') })).toBe('http://192.168.0.10:7180/reports/master');
  });

  it('installs exactly one zero-argument function on window', () => {
    installHubHandoffBridge(() => null);
    expect(typeof window[HUB_HANDOFF_BRIDGE]).toBe('function');
    expect(window[HUB_HANDOFF_BRIDGE].length).toBe(0);
  });

  it('the installed function reports null with no hub, and a url once there is one', () => {
    installHubHandoffBridge(() => null);
    expect(window[HUB_HANDOFF_BRIDGE]()).toBeNull();

    localStorage.setItem(HUB_URL_KEY, HUB);
    expect(window[HUB_HANDOFF_BRIDGE]()).toBe(`${HUB}${window.location.pathname}`);
  });

  /**
   * The shell polls this every 60s on a live till. It must read the cart at CALL
   * time, not at install time — a bridge that closed over the cart once would hand
   * the shell the cart from app start for the rest of the shift.
   */
  it('reads the cart fresh on every call', () => {
    localStorage.setItem(HUB_URL_KEY, HUB);
    let cart = null;
    installHubHandoffBridge(() => cart);
    expect(window[HUB_HANDOFF_BRIDGE]()).not.toContain('#');

    cart = { surface: 'qsr-pos', items: [{ n: 'Chai', q: 1 }] };
    expect(window[HUB_HANDOFF_BRIDGE]()).toContain('#rbhandoff=');

    cart = null;
    expect(window[HUB_HANDOFF_BRIDGE]()).not.toContain('#');
  });

  it('an installed bridge never throws, whatever the getter does', () => {
    localStorage.setItem(HUB_URL_KEY, HUB);
    installHubHandoffBridge(() => { throw new Error('boom'); });
    expect(() => window[HUB_HANDOFF_BRIDGE]()).not.toThrow();
    expect(window[HUB_HANDOFF_BRIDGE]()).toBeNull();
  });
});
