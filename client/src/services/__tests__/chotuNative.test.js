import { describe, it, expect, beforeEach, vi } from 'vitest';
import { notifyNativeSession, resetNativeSessionForTest, inChotuApp, checkInAnotherPerson } from '../chotuNative.js';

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
