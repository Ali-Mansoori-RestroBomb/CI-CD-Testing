import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useKioskScreenLock, releaseKioskScreen } from '../useKioskScreenLock.js';

let inFullscreen;
const request = vi.fn(() => { inFullscreen = document.documentElement; return Promise.resolve(); });
const exit = vi.fn(() => Promise.resolve());
const keyLock = vi.fn(() => Promise.resolve());
const keyUnlock = vi.fn();

beforeEach(() => {
  inFullscreen = null;
  request.mockClear(); exit.mockClear(); keyLock.mockClear(); keyUnlock.mockClear();
  document.documentElement.requestFullscreen = request;
  document.exitFullscreen = exit;
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => inFullscreen });
  Object.defineProperty(navigator, 'keyboard', { configurable: true, value: { lock: keyLock, unlock: keyUnlock } });
});
afterEach(() => { vi.restoreAllMocks(); });

const tap = () => window.dispatchEvent(new Event('pointerup'));

describe('useKioskScreenLock', () => {
  it('does nothing at all when off', () => {
    const push = vi.spyOn(window.history, 'pushState');
    renderHook(() => useKioskScreenLock(false));
    tap();
    expect(request).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('goes full screen on the first tap, and does not re-ask while already there', () => {
    renderHook(() => useKioskScreenLock(true));
    expect(request).not.toHaveBeenCalled();
    tap();
    expect(request).toHaveBeenCalledTimes(1);
    tap();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('comes back on the next tap after someone leaves full screen', () => {
    renderHook(() => useKioskScreenLock(true));
    tap();
    inFullscreen = null; // Esc, or a swipe
    tap();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('holds Esc once in full screen', () => {
    renderHook(() => useKioskScreenLock(true));
    tap();
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(keyLock).toHaveBeenCalledWith(['Escape', 'F11']);
  });

  it('the back button stays on the kiosk', () => {
    const push = vi.spyOn(window.history, 'pushState');
    renderHook(() => useKioskScreenLock(true));
    expect(push).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(push).toHaveBeenCalledTimes(2);
  });

  it('a browser with no full screen, or one that refuses, does not break the tap', () => {
    delete document.documentElement.requestFullscreen;
    renderHook(() => useKioskScreenLock(true));
    expect(tap).not.toThrow();
    document.documentElement.requestFullscreen = vi.fn(() => Promise.reject(new Error('denied')));
    expect(tap).not.toThrow();
  });

  it('stops everything when turned off', () => {
    const { unmount } = renderHook(() => useKioskScreenLock(true));
    unmount();
    tap();
    expect(request).not.toHaveBeenCalled();
  });
});

describe('releaseKioskScreen', () => {
  it('lets go of the keys and full screen', () => {
    inFullscreen = document.documentElement;
    releaseKioskScreen();
    expect(keyUnlock).toHaveBeenCalled();
    expect(exit).toHaveBeenCalled();
  });
  it('is safe when not in full screen', () => {
    expect(() => releaseKioskScreen()).not.toThrow();
    expect(exit).not.toHaveBeenCalled();
  });
});
