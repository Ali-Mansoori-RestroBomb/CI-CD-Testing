// customer-pwa/src/utils/__tests__/device.test.js
//
// Two different questions, deliberately kept apart:
//
//   isStandalone()       — "is this an INSTALLED app?"  App.jsx routes on it
//                          (PWAHomePage vs the marketing LandingPage) and
//                          InstallPrompt suppresses the iOS hint on it.
//   isInstalledDisplay() — "is the browser chrome gone?"  the pull-to-refresh gate.
//
// Widening isStandalone() to cover fullscreen/minimal-ui fed the gesture's question
// to the routing consumers: a plain browser tab in F11 fullscreen got the installed
// home screen instead of the landing page, and lost its iOS install hint. Same split
// as client/ and fleet-pwa/, which name the two functions separately.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { isStandalone, isInstalledDisplay, onDisplayModeChange } from '../device.js';

function mockMatchMedia(matching = []) {
  const listeners = new Map();
  window.matchMedia = vi.fn((q) => ({
    matches: matching.includes(q),
    media: q,
    addEventListener: (_e, cb) => listeners.set(q, cb),
    removeEventListener: () => listeners.delete(q),
  }));
  return listeners;
}

afterEach(() => { delete window.navigator.standalone; vi.restoreAllMocks(); });

describe('isStandalone — installed app, for routing', () => {
  it('is false in an ordinary browser tab', () => {
    mockMatchMedia([]);
    expect(isStandalone()).toBe(false);
  });

  it('is false for a browser tab in F11 fullscreen — that is not an install', () => {
    // The regression: App.jsx does `isStandalone() ? <PWAHomePage/> : <LandingPage/>`,
    // so a widened answer here silently swaps the marketing site for the app shell.
    mockMatchMedia(['(display-mode: fullscreen)']);
    expect(isStandalone()).toBe(false);
  });

  it('is false for minimal-ui', () => {
    mockMatchMedia(['(display-mode: minimal-ui)']);
    expect(isStandalone()).toBe(false);
  });

  it('is true for an installed home-screen app', () => {
    mockMatchMedia(['(display-mode: standalone)']);
    expect(isStandalone()).toBe(true);
  });

  it('is true on iOS, which sets navigator.standalone and no display-mode', () => {
    mockMatchMedia([]);
    window.navigator.standalone = true;
    expect(isStandalone()).toBe(true);
  });
});

describe('isInstalledDisplay — no browser chrome, for the pull gesture', () => {
  it('is false in an ordinary browser tab', () => {
    mockMatchMedia([]);
    expect(isInstalledDisplay()).toBe(false);
  });

  it('is true in fullscreen, where the toolbar and its refresh button are gone', () => {
    mockMatchMedia(['(display-mode: fullscreen)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true for minimal-ui', () => {
    mockMatchMedia(['(display-mode: minimal-ui)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true for an installed home-screen app', () => {
    mockMatchMedia(['(display-mode: standalone)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true on iOS, which sets navigator.standalone and no display-mode', () => {
    mockMatchMedia([]);
    window.navigator.standalone = true;
    expect(isInstalledDisplay()).toBe(true);
  });
});

describe('onDisplayModeChange', () => {
  it('reports the gesture question, not the routing one, when fullscreen arrives', () => {
    const listeners = mockMatchMedia([]);
    const seen = [];
    onDisplayModeChange((v) => seen.push(v));

    mockMatchMedia(['(display-mode: fullscreen)']);
    listeners.get('(display-mode: fullscreen)')();

    expect(seen).toEqual([true]);
  });

  it('unsubscribing stops the callbacks', () => {
    const listeners = mockMatchMedia([]);
    const off = onDisplayModeChange(() => {});
    off();
    expect(listeners.size).toBe(0);
  });
});
