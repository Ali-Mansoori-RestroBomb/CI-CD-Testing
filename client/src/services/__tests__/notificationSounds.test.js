import { describe, it, expect, beforeEach, vi } from 'vitest';
import { playTone, isMuted, setMuted } from '../notificationSounds.js';

// ---------------------------------------------------------------------------
// Fake Web Audio API — must be installed before the first playTone call so the
// lazy AudioContext singleton picks it up on first use.
// ---------------------------------------------------------------------------

const mockCtx = {
  state: 'running',
  currentTime: 0,
  destination: {},
  createOscillator: vi.fn(() => ({
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    frequency: { value: 0 },
    type: '',
  })),
  createGain: vi.fn(() => ({
    connect: vi.fn(),
    gain: {
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
    },
  })),
};

window.AudioContext = vi.fn(() => mockCtx);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('notificationSounds', () => {
  beforeEach(() => {
    // Reset oscillator / gain call counts without destroying the implementation.
    mockCtx.createOscillator.mockClear();
    mockCtx.createGain.mockClear();
    // Reset mute state.
    localStorage.removeItem('rb_notif_muted');
  });

  it('playTone rising creates at least 1 oscillator and does not throw', () => {
    expect(() => playTone('rising', { volume: 0.5 })).not.toThrow();
    expect(mockCtx.createOscillator.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('setMuted(true) prevents any oscillator from being created', () => {
    setMuted(true);
    playTone('rising');
    expect(mockCtx.createOscillator.mock.calls.length).toBe(0);
  });

  it('unknown tone key does not throw (falls back to soft)', () => {
    expect(() => playTone('zzz')).not.toThrow();
    // soft has exactly 1 step — 1 oscillator created via fallback
    expect(mockCtx.createOscillator.mock.calls.length).toBe(1);
  });

  it('isMuted reflects setMuted calls', () => {
    expect(isMuted()).toBe(false);
    setMuted(true);
    expect(isMuted()).toBe(true);
    setMuted(false);
    expect(isMuted()).toBe(false);
  });
});

describe('suspended AudioContext (#24)', () => {
  it('resumes a suspended context so unmuting actually restores sound', () => {
    // Browsers suspend an idle/backgrounded AudioContext. Scheduling oscillators
    // on a suspended context is SILENT and throws nothing — which is exactly why
    // "turn sound off, then back on" appeared to do nothing after a quiet period.
    mockCtx.state = 'suspended';
    mockCtx.resume = vi.fn(() => { mockCtx.state = 'running'; });
    setMuted(false);

    playTone('soft');

    expect(mockCtx.resume).toHaveBeenCalled();
    mockCtx.state = 'running';
  });

  it('does not call resume when the context is already running', () => {
    mockCtx.state = 'running';
    mockCtx.resume = vi.fn();
    setMuted(false);

    playTone('soft');

    expect(mockCtx.resume).not.toHaveBeenCalled();
  });

  it('still schedules the tone after resuming', () => {
    mockCtx.state = 'suspended';
    mockCtx.resume = vi.fn(() => { mockCtx.state = 'running'; });
    mockCtx.createOscillator.mockClear();
    setMuted(false);

    playTone('soft');

    expect(mockCtx.createOscillator).toHaveBeenCalled();
    mockCtx.state = 'running';
  });
});

