import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * The bell that keeps ringing until someone answers it. La Tinns, 2026-11-13:
 * a half-second chime is missed at a busy counter and the app order sits unmade.
 */
let played, paused, instances;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  played = 0; paused = 0; instances = [];
  class FakeAudio {
    constructor(src) {
      this.src = src; this.loop = false; this.volume = 1; this.paused = true; this.currentTime = 0;
      instances.push(this);
    }
    play() { played += 1; this.paused = false; return Promise.resolve(); }
    pause() { paused += 1; this.paused = true; }
  }
  vi.stubGlobal('Audio', FakeAudio);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const load = () => import('../ringAlert.js');

describe('ringAlert', () => {
  it('loops, rather than playing once', async () => {
    const { startRing } = await load();
    startRing({ id: 'n1' });
    expect(played).toBe(1);
    expect(instances[0].loop).toBe(true);
  });

  it('keeps ringing until it is stopped', async () => {
    const { startRing, stopRing, isRinging } = await load();
    startRing({ id: 'n1' });
    vi.advanceTimersByTime(30_000);
    expect(isRinging()).toBe(true);
    stopRing({ id: 'n1' });
    expect(isRinging()).toBe(false);
  });

  it('gives up on its own, so a bell nobody answers does not ring all day', async () => {
    // A ring that never stops trains staff to mute the device, and then nothing
    // is ever heard. The notification stays on screen regardless.
    const { startRing, isRinging } = await load();
    startRing({ id: 'n1', maxMs: 60_000 });
    vi.advanceTimersByTime(59_000);
    expect(isRinging()).toBe(true);
    vi.advanceTimersByTime(2_000);
    expect(isRinging()).toBe(false);
  });

  it('stopping an OLD notification does not silence a newer order', async () => {
    const { startRing, stopRing, isRinging } = await load();
    startRing({ id: 'old' });
    startRing({ id: 'new' });
    stopRing({ id: 'old' });
    expect(isRinging()).toBe(true);
    stopRing({ id: 'new' });
    expect(isRinging()).toBe(false);
  });

  it('a second order restarts one bell instead of layering two', async () => {
    const { startRing } = await load();
    startRing({ id: 'a' });
    startRing({ id: 'b' });
    expect(instances).toHaveLength(1);
  });

  it('an unqualified stop silences whatever is ringing', async () => {
    const { startRing, stopRing, isRinging } = await load();
    startRing({ id: 'n1' });
    stopRing();
    expect(isRinging()).toBe(false);
  });

  it('survives a browser that refuses to play without interaction', async () => {
    vi.stubGlobal('Audio', class { constructor() { this.paused = true; } play() { return Promise.reject(new Error('NotAllowed')); } pause() {} });
    const { startRing } = await load();
    expect(() => startRing({ id: 'n1' })).not.toThrow();
  });
});
