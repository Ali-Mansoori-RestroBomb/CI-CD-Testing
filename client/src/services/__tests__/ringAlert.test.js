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

/**
 * Answering the order stops its bell.
 *
 * The bell's whole purpose is "a customer order is waiting, accept or reject
 * it". Accepting IS the answer, so the noise must stop then — not only when
 * someone separately marks a notification read.
 */
describe('stopRingForRef — accepting the order silences its bell', () => {
  it('stops the ring that belongs to this order', async () => {
    const { startRing, isRinging, stopRingForRef } = await load();
    startRing({ id: 'n1', ref: 'order-1' });
    expect(isRinging()).toBe(true);
    expect(stopRingForRef('order-1')).toBe(true);
    expect(isRinging()).toBe(false);
  });

  it('leaves a bell that is about a DIFFERENT order ringing', async () => {
    // Two orders waiting; dealing with one must not hide the other.
    const { startRing, isRinging, stopRingForRef } = await load();
    startRing({ id: 'n2', ref: 'order-2' });
    expect(stopRingForRef('order-1')).toBe(false);
    expect(isRinging()).toBe(true);
  });

  it('compares ids as strings, so an ObjectId works', async () => {
    const { startRing, isRinging, stopRingForRef } = await load();
    startRing({ id: 'n3', ref: '6af72a8dcc40cbe108d3da9f' });
    expect(stopRingForRef({ toString: () => '6af72a8dcc40cbe108d3da9f' })).toBe(true);
    expect(isRinging()).toBe(false);
  });

  it('is a no-op when nothing is ringing', async () => {
    const { stopRingForRef } = await load();
    expect(stopRingForRef('order-1')).toBe(false);
  });

  it('is a no-op for a ring started without a ref', async () => {
    const { startRing, isRinging, stopRingForRef } = await load();
    startRing({ id: 'n4' });
    expect(stopRingForRef('order-1')).toBe(false);
    expect(isRinging()).toBe(true);
  });
});

/**
 * The bell was silent in production from the day it shipped, and every test
 * above still passed: they stub `Audio`, so they prove the module calls play()
 * and never that there is anything to play. `public/sounds/aggregator-ring.mp3`
 * was committed as a 0-byte placeholder (11f52119) and stayed that way — both
 * this bell and the aggregator ring loaded an empty file, `play()` rejected, and
 * the rejection is deliberately swallowed so a dead speaker cannot break the
 * notification itself. Nothing anywhere said a word.
 *
 * So this suite also checks the asset exists and has audio in it. An empty or
 * truncated file is the one failure the stubs can never see.
 */
describe('the ring asset itself', () => {
  // jsdom makes import.meta.url an http URL, so resolve from the Vitest root
  // (client/) on the filesystem instead.
  const ringPath = 'public/sounds/aggregator-ring.mp3';
  const readRing = async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    return readFileSync(resolve(process.cwd(), ringPath));
  };

  it('is present and is not an empty placeholder', async () => {
    const bytes = await readRing();
    // A second of listenable mono mp3 is several KB; anything under 1 KB is a stub.
    expect(bytes.byteLength).toBeGreaterThan(1024);
  });

  it('is really an mp3, so the browser will decode it', async () => {
    const bytes = await readRing();
    // Either an ID3 tag or a raw MPEG frame sync (0xFF 0xEx/0xFx).
    const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    const frameSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    expect(id3 || frameSync).toBe(true);
  });

  it('is the file ringAlert actually asks for', async () => {
    const { startRing } = await load();
    startRing({ id: 'n1' });
    expect(instances[0].src).toBe(`/${ringPath.replace('public/', '')}`);
  });
});

/**
 * Autoplay permission is granted PER ELEMENT. These pin the fault that left La
 * Tinns silent on 2026-11-17 with the order banner visible on screen: the unlock
 * primed a throwaway element, the bell rang on a different one, the rejection was
 * swallowed, and the "Enable sound" prompt had already hidden itself.
 *
 * Proven in their own Chrome 158 before this was written:
 *   play() with no prior gesture -> NotAllowedError
 *   play() after priming THAT element -> plays
 */
describe('permission to actually make a sound', () => {
  /**
   * An Audio that follows the real browser rules, not a convenient subset:
   *
   *   - a MUTED play() always resolves, and grants NOTHING. This is the trap:
   *     priming muted looks like success everywhere while unmuted playback stays
   *     blocked.
   *   - an UNMUTED play() resolves only inside a user gesture, or after one has
   *     already granted this element activation.
   *   - activation is per element, and is granted by the unmuted play, not by
   *     the gesture merely happening.
   */
  function installGatedAudio() {
    const state = { inGesture: false, playCalls: 0, instances: [] };
    class GatedAudio {
      constructor(src) {
        this.src = src; this.loop = false; this.volume = 1;
        this.muted = false; this.paused = true; this.currentTime = 0;
        this._activated = false;
        state.instances.push(this);
      }
      play() {
        state.playCalls += 1;
        if (this.muted) { this.paused = false; return Promise.resolve(); }
        if (this._activated || state.inGesture) {
          this._activated = true;
          this.paused = false;
          return Promise.resolve();
        }
        const err = new Error("play() failed because the user didn't interact with the document first.");
        err.name = 'NotAllowedError';
        return Promise.reject(err);
      }
      pause() { this.paused = true; }
    }
    vi.stubGlobal('Audio', GatedAudio);
    return state;
  }

  it('priming OUTSIDE a gesture reports failure rather than a false success', async () => {
    // The regression this guards: priming muted would resolve here and claim the
    // bell is ready, so the hook would stop waiting for a gesture that counts.
    const state = installGatedAudio();
    const { unlockRing, startRing, isRingBlocked } = await load();
    state.inGesture = false;
    expect(await unlockRing()).toBe(false);
    startRing({ id: 'n1' });
    await vi.waitFor(() => expect(isRingBlocked()).toBe(true));
  });

  it('primes audibly-but-silently, never muted', async () => {
    const state = installGatedAudio();
    const { unlockRing } = await load();
    state.inGesture = true;
    await unlockRing();
    const el = state.instances[0];
    expect(el._activated).toBe(true);   // only an UNMUTED play sets this
    expect(el.muted).toBe(false);
  });

  it('puts the volume back after priming, so the bell is not left at a whisper', async () => {
    const state = installGatedAudio();
    const { unlockRing, startRing } = await load();
    state.inGesture = true;
    await unlockRing();
    expect(state.instances[0].volume).toBe(1);
    startRing({ id: 'n1', volume: 1 });
    expect(state.instances[0].volume).toBe(1);
  });

  it('reports blocked when the browser refuses, instead of swallowing it', async () => {
    installGatedAudio();
    const { startRing, isRingBlocked } = await load();
    expect(isRingBlocked()).toBe(false);
    startRing({ id: 'n1' });
    await vi.waitFor(() => expect(isRingBlocked()).toBe(true));
  });

  it('unlocking primes the SAME element the bell rings on', async () => {
    const state = installGatedAudio();
    const { unlockRing, startRing, isRingBlocked } = await load();

    state.inGesture = true;
    expect(await unlockRing()).toBe(true);
    // One element total — priming a second would be the original bug.
    expect(state.instances).toHaveLength(1);

    startRing({ id: 'n1' });
    await Promise.resolve();
    expect(isRingBlocked()).toBe(false);
    expect(state.instances[0].paused).toBe(false);
  });

  it('leaves the bell unmuted and rewound after priming', async () => {
    const state = installGatedAudio();
    const { unlockRing } = await load();
    state.inGesture = true;
    await unlockRing();
    expect(state.instances[0].muted).toBe(false);
    expect(state.instances[0].currentTime).toBe(0);
  });

  it('tells subscribers the moment a ring is refused', async () => {
    installGatedAudio();
    const { startRing, subscribeRingBlocked } = await load();
    const seen = [];
    subscribeRingBlocked((v) => seen.push(v));
    startRing({ id: 'n1' });
    await vi.waitFor(() => expect(seen).toContain(true));
  });

  it('clears blocked once a ring really plays', async () => {
    const state = installGatedAudio();
    const { startRing, unlockRing, isRingBlocked } = await load();
    startRing({ id: 'n1' });
    await vi.waitFor(() => expect(isRingBlocked()).toBe(true));
    state.inGesture = true;
    await unlockRing();
    startRing({ id: 'n2' });
    await vi.waitFor(() => expect(isRingBlocked()).toBe(false));
  });

  it('never throws out of startRing, however the browser refuses', async () => {
    installGatedAudio();
    const { startRing } = await load();
    expect(() => startRing({ id: 'n1' })).not.toThrow();
  });

  it('unsubscribing stops the callbacks', async () => {
    installGatedAudio();
    const { startRing, subscribeRingBlocked } = await load();
    const seen = [];
    const off = subscribeRingBlocked((v) => seen.push(v));
    off();
    startRing({ id: 'n1' });
    await Promise.resolve(); await Promise.resolve();
    expect(seen).toHaveLength(0);
  });
});
