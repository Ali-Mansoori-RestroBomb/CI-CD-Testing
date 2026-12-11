import { describe, it, expect, vi, afterEach } from 'vitest';
import { isInstalledDisplay, onDisplayModeChange } from '../displayMode.js';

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

describe('isInstalledDisplay', () => {
  it('is false in an ordinary browser tab', () => {
    mockMatchMedia([]);
    expect(isInstalledDisplay()).toBe(false);
  });

  it('is true for an installed home-screen app', () => {
    mockMatchMedia(['(display-mode: standalone)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true in fullscreen — the POS enters it at runtime', () => {
    mockMatchMedia(['(display-mode: fullscreen)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true for minimal-ui', () => {
    mockMatchMedia(['(display-mode: minimal-ui)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true on iOS, which sets navigator.standalone and no display-mode', () => {
    mockMatchMedia([]);
    window.navigator.standalone = true;
    expect(isInstalledDisplay()).toBe(true);
  });
});

describe('onDisplayModeChange', () => {
  it('reports a change when the window enters fullscreen mid-session', () => {
    const listeners = mockMatchMedia([]);
    const seen = [];
    onDisplayModeChange((v) => seen.push(v));

    mockMatchMedia(['(display-mode: fullscreen)']);
    listeners.get('(display-mode: fullscreen)')();

    expect(seen).toEqual([true]);
  });

  it('unsubscribing stops the callbacks', () => {
    const listeners = mockMatchMedia([]);
    const seen = [];
    const off = onDisplayModeChange((v) => seen.push(v));
    off();
    expect(listeners.size).toBe(0);
  });
});
