import { describe, test, expect, vi, afterEach } from 'vitest';
import { getLocation, registerPush } from '../nativeBridge.js';

afterEach(() => { delete window.RbStaff; vi.restoreAllMocks(); });

describe('nativeBridge', () => {
  test('uses the shell location and carries isMock', async () => {
    window.RbStaff = { getLocation: () => JSON.stringify({ lat: 1.5, lng: 2.5, accuracy: 4, isMock: true }) };
    expect(await getLocation()).toEqual({ lat: 1.5, lng: 2.5, accuracy: 4, isMock: true });
  });
  test('rejects a shell reply with no fix', async () => {
    window.RbStaff = { getLocation: () => JSON.stringify({ error: 'off' }) };
    await expect(getLocation()).rejects.toThrow();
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
    window.RbStaff = { getPushToken: () => 'tok' };
    expect(await registerPush(reg)).toBe('tok');
    expect(reg).toHaveBeenCalledWith('tok');
  });
});
