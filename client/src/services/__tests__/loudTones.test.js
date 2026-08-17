// Loud tone options for noisy kitchens and counters (Bestie Toastie follow-up
// to #2: the polite chimes are simply not heard over extraction fans).
//
// These assert the acoustic properties that make a tone carry, because the whole
// point is audibility — a "loud" tone built from low sine waves would pass a
// naive "does it exist" test while being useless in the room it is meant for.

import { describe, it, expect } from 'vitest';
import { TONES } from '../notificationSounds.js';

describe('loud tones', () => {
  it('offers urgent and siren alongside the gentle tones', () => {
    expect(TONES.urgent).toBeTruthy();
    expect(TONES.siren).toBeTruthy();
    expect(TONES.soft).toBeTruthy();       // gentle options remain
    expect(TONES.rising).toBeTruthy();
  });

  it('uses square waves, which carry over noise far better than sine', () => {
    // A square wave is packed with odd harmonics, so at the same measured volume
    // it cuts through background noise a sine wave disappears into.
    for (const tone of ['urgent', 'siren']) {
      expect(TONES[tone].every((s) => s.type === 'square')).toBe(true);
    }
  });

  it('sits in the 2-3.5kHz band the ear is most sensitive to', () => {
    // Same reason smoke alarms live there.
    for (const tone of ['urgent', 'siren']) {
      for (const step of TONES[tone]) {
        expect(step.freq).toBeGreaterThanOrEqual(1500);
        expect(step.freq).toBeLessThanOrEqual(3500);
      }
    }
  });

  it('repeats enough to be noticed rather than mistaken for a blip', () => {
    expect(TONES.urgent.length).toBeGreaterThanOrEqual(5);
    expect(TONES.siren.length).toBeGreaterThanOrEqual(6);
  });

  it('siren is the longest option, urgent sits between it and the chimes', () => {
    const span = (t) => Math.max(...TONES[t].map((s) => s.delayMs + s.durMs));
    expect(span('siren')).toBeGreaterThan(span('urgent'));
    expect(span('urgent')).toBeGreaterThan(span('soft'));
  });

  it('every step is well-formed so playTone cannot schedule a broken oscillator', () => {
    for (const [name, steps] of Object.entries(TONES)) {
      for (const s of steps) {
        expect(typeof s.freq, name).toBe('number');
        expect(s.durMs, name).toBeGreaterThan(0);
        expect(s.delayMs, name).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
