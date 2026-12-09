import { describe, it, expect, beforeEach, vi } from 'vitest';
import { notifyNativeSession, notifyNativeSpeaking, resetNativeSessionForTest, inChotuApp, checkInAnotherPerson } from '../chotuNative.js';

const user = { id: 's1', restaurantId: 'r1' };

describe('notifyNativeSession', () => {
  beforeEach(() => resetNativeSessionForTest());

  it('is a no-op in a plain browser (no bridge)', () => {
    expect(notifyNativeSession(user, {})).toBe(false);
  });

  it('tells the app who signed in', () => {
    const sessionReady = vi.fn();
    expect(notifyNativeSession(user, { Chotu: { sessionReady } })).toBe(true);
    expect(sessionReady).toHaveBeenCalledWith('s1', 'r1');
  });

  it('starts voice once per person, not on every store update', () => {
    const sessionReady = vi.fn();
    const win = { Chotu: { sessionReady } };
    notifyNativeSession(user, win);
    notifyNativeSession({ ...user, name: 'changed' }, win);
    expect(sessionReady).toHaveBeenCalledTimes(1);
  });

  it('re-notifies after logout and sign-in, and for a different person', () => {
    const sessionReady = vi.fn();
    const win = { Chotu: { sessionReady } };
    notifyNativeSession(user, win);
    notifyNativeSession(null, win);
    notifyNativeSession(user, win);
    notifyNativeSession({ id: 's2', restaurantId: 'r1' }, win);
    expect(sessionReady).toHaveBeenCalledTimes(3);
  });

  it('skips a user with no restaurant (superadmin, group owner outside a branch)', () => {
    const sessionReady = vi.fn();
    expect(notifyNativeSession({ id: 's1' }, { Chotu: { sessionReady } })).toBe(false);
    expect(sessionReady).not.toHaveBeenCalled();
  });

  it('a throwing bridge never breaks the dashboard', () => {
    const win = { Chotu: { sessionReady: () => { throw new Error('boom'); } } };
    expect(notifyNativeSession(user, win)).toBe(false);
  });
});

describe('shared phone', () => {
  beforeEach(() => resetNativeSessionForTest());

  it('checks the person in WITH their name when the app supports it', () => {
    const personReady = vi.fn();
    const sessionReady = vi.fn();
    notifyNativeSession({ id: 's1', restaurantId: 'r1', name: 'Rajesh' }, { Chotu: { personReady, sessionReady } });
    expect(personReady).toHaveBeenCalledWith('s1', 'r1', 'Rajesh');
    expect(sessionReady).not.toHaveBeenCalled();
  });

  it('knows when it runs inside the app, and asks it to check in another person', () => {
    const checkInAnother = vi.fn();
    expect(inChotuApp({})).toBe(false);
    expect(inChotuApp({ Chotu: {} })).toBe(true);
    checkInAnotherPerson({ Chotu: { checkInAnother } });
    expect(checkInAnother).toHaveBeenCalled();
  });
});

/**
 * F2 (#179). The bridge has always had `setSpeaking` and nothing in the web
 * called it, so the server's deferral rule could never fire from the dashboard
 * side: Chotu would talk over the captain mid-sentence with a guest.
 */
describe('notifyNativeSpeaking', () => {
  it('is a no-op in a plain browser (no bridge)', () => {
    expect(notifyNativeSpeaking(1200, {})).toBe(false);
  });

  it('tells the app how long this line runs', () => {
    const setSpeaking = vi.fn();
    expect(notifyNativeSpeaking(1200, { Chotu: { setSpeaking } })).toBe(true);
    expect(setSpeaking).toHaveBeenCalledWith(1200);
  });

  it('rounds to whole milliseconds — the bridge takes an Int', () => {
    const setSpeaking = vi.fn();
    notifyNativeSpeaking(1200.7, { Chotu: { setSpeaking } });
    expect(setSpeaking).toHaveBeenCalledWith(1201);
  });

  // ChotuBridge.setSpeaking accepts 1..60_000 and silently drops anything else,
  // so sending out-of-range values would look like it worked and do nothing.
  it('clamps into the range the bridge actually accepts', () => {
    const setSpeaking = vi.fn();
    notifyNativeSpeaking(0, { Chotu: { setSpeaking } });
    notifyNativeSpeaking(9_999_999, { Chotu: { setSpeaking } });
    expect(setSpeaking).toHaveBeenNthCalledWith(1, 1);
    expect(setSpeaking).toHaveBeenNthCalledWith(2, 60_000);
  });

  it('ignores a duration that is not a number', () => {
    const setSpeaking = vi.fn();
    expect(notifyNativeSpeaking(undefined, { Chotu: { setSpeaking } })).toBe(false);
    expect(notifyNativeSpeaking(NaN, { Chotu: { setSpeaking } })).toBe(false);
    expect(setSpeaking).not.toHaveBeenCalled();
  });

  it('survives an older app build with no setSpeaking', () => {
    expect(notifyNativeSpeaking(500, { Chotu: {} })).toBe(false);
  });
});
