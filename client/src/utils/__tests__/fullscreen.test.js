// client/src/utils/__tests__/fullscreen.test.js
// TDD: Task 2 — browser-fullscreen helper unit tests
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enterFullscreen, exitFullscreen, isFullscreen, onFullscreenChange } from '../fullscreen.js';

describe('fullscreen helper', () => {
  let requestFullscreenSpy;
  let exitFullscreenSpy;

  beforeEach(() => {
    // Mock requestFullscreen on documentElement
    requestFullscreenSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      value: requestFullscreenSpy,
      configurable: true,
      writable: true,
    });

    // Mock exitFullscreen on document
    exitFullscreenSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document, 'exitFullscreen', {
      value: exitFullscreenSpy,
      configurable: true,
      writable: true,
    });

    // Default: not in fullscreen
    Object.defineProperty(document, 'fullscreenElement', {
      value: null,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('enterFullscreen()', () => {
    it('calls document.documentElement.requestFullscreen', async () => {
      await enterFullscreen();
      expect(requestFullscreenSpy).toHaveBeenCalledOnce();
    });
  });

  describe('exitFullscreen()', () => {
    it('calls document.exitFullscreen when fullscreenElement is set', () => {
      Object.defineProperty(document, 'fullscreenElement', {
        value: document.body,
        configurable: true,
        writable: true,
      });
      exitFullscreen();
      expect(exitFullscreenSpy).toHaveBeenCalledOnce();
    });

    it('does NOT call document.exitFullscreen when fullscreenElement is null', () => {
      exitFullscreen();
      expect(exitFullscreenSpy).not.toHaveBeenCalled();
    });
  });

  describe('isFullscreen()', () => {
    it('returns false when fullscreenElement is null', () => {
      expect(isFullscreen()).toBe(false);
    });

    it('returns true when fullscreenElement is set', () => {
      Object.defineProperty(document, 'fullscreenElement', {
        value: document.body,
        configurable: true,
        writable: true,
      });
      expect(isFullscreen()).toBe(true);
    });
  });

  describe('onFullscreenChange()', () => {
    it('fires the callback when a fullscreenchange event is dispatched', () => {
      const cb = vi.fn();
      onFullscreenChange(cb);
      document.dispatchEvent(new Event('fullscreenchange'));
      expect(cb).toHaveBeenCalledOnce();
    });

    it('returns an unsubscribe function that stops the callback', () => {
      const cb = vi.fn();
      const unsub = onFullscreenChange(cb);
      unsub();
      document.dispatchEvent(new Event('fullscreenchange'));
      expect(cb).not.toHaveBeenCalled();
    });
  });
});
