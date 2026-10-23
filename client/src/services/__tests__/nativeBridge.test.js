import { describe, test, expect, vi, afterEach } from 'vitest';
import { getLocation, registerPush } from '../nativeBridge.js';

afterEach(() => { delete window.RbStaff; vi.restoreAllMocks(); vi.useRealTimers(); });

/** A fake shell: replies to each request through the page's onmessage handler. */
function fakeShell(answers) {
  const shell = {
    onmessage: null,
    postMessage: vi.fn((raw) => {
      const { id, type } = JSON.parse(raw);
      queueMicrotask(() => shell.onmessage({ data: JSON.stringify({ id, result: answers[type] }) }));
    }),
  };
  window.RbStaff = shell;
  return shell;
}

describe('nativeBridge', () => {
  test('uses the shell location and carries isMock', async () => {
    const shell = fakeShell({ getLocation: JSON.stringify({ lat: 1.5, lng: 2.5, accuracy: 4, isMock: true }) });
    expect(await getLocation()).toEqual({ lat: 1.5, lng: 2.5, accuracy: 4, isMock: true });
    expect(JSON.parse(shell.postMessage.mock.calls[0][0]).type).toBe('getLocation');
  });
  test('rejects a shell reply with no fix', async () => {
    fakeShell({ getLocation: JSON.stringify({ error: 'off' }) });
    await expect(getLocation()).rejects.toThrow();
  });
  test('rejects when the shell never answers', async () => {
    vi.useFakeTimers();
    window.RbStaff = { onmessage: null, postMessage: vi.fn() };
    const p = getLocation();
    const assertion = expect(p).rejects.toThrow('bridge_timeout');
    await vi.advanceTimersByTimeAsync(10000);
    await assertion;
  });
  test('falls back to browser geolocation with isMock false', async () => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition: (ok) => ok({ coords: { latitude: 3, longitude: 4, accuracy: 9 } }),
    } });
    expect(await getLocation()).toEqual({ lat: 3, lng: 4, accuracy: 9, isMock: false });
  });
  test('registerPush hands the shell token to the callback; no shell is a no-op', async () => {
    const reg = vi.fn().mockResolvedValue();
    expect(await registerPush(reg)).toBeNull();
    fakeShell({ getPushToken: 'tok' });
    expect(await registerPush(reg)).toBe('tok');
    expect(reg).toHaveBeenCalledWith('tok');
  });
  test('an empty push token registers nothing', async () => {
    const reg = vi.fn();
    fakeShell({ getPushToken: '' });
    expect(await registerPush(reg)).toBeNull();
    expect(reg).not.toHaveBeenCalled();
  });
});
