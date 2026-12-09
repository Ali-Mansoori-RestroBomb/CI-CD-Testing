import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  setUnlockPrompt, setGrant, clearGrant, getGrantToken, requestUnlock,
} from '../inventoryUnlock.js';

beforeEach(() => { clearGrant(); setUnlockPrompt(null); });

describe('grant storage', () => {
  it('returns a live grant', () => {
    setGrant({ token: 't1', expiresAt: new Date(Date.now() + 60_000) });
    expect(getGrantToken()).toBe('t1');
  });

  it('treats an expired grant as absent, so the next call re-prompts', () => {
    setGrant({ token: 't1', expiresAt: new Date(Date.now() - 1000) });
    expect(getGrantToken()).toBeNull();
  });

  it('is empty until something is stored', () => {
    expect(getGrantToken()).toBeNull();
  });

  it('does not persist to localStorage — a grant must not outlive the tab', () => {
    setGrant({ token: 'secret-grant', expiresAt: new Date(Date.now() + 60_000) });
    const dumped = JSON.stringify(globalThis.localStorage ?? {});
    expect(dumped.includes('secret-grant')).toBe(false);
  });
});

describe('requestUnlock', () => {
  it('exchanges the password for a grant', async () => {
    setUnlockPrompt(async () => '1234');
    const axios = { post: vi.fn(async () => ({ data: { locked: true, token: 'g1', expiresAt: new Date(Date.now() + 60_000) } })) };
    const token = await requestUnlock(axios);
    expect(token).toBe('g1');
    expect(getGrantToken()).toBe('g1');
    expect(axios.post).toHaveBeenCalledWith('/restaurants/me/inventory/unlock', { password: '1234' });
  });

  it('returns null when the user cancels, and stores nothing', async () => {
    setUnlockPrompt(async () => null);
    const axios = { post: vi.fn() };
    expect(await requestUnlock(axios)).toBeNull();
    expect(axios.post).not.toHaveBeenCalled();
    expect(getGrantToken()).toBeNull();
  });

  it('returns null on a wrong password without storing a grant', async () => {
    setUnlockPrompt(async () => 'wrong');
    const axios = { post: vi.fn(async () => { throw new Error('401'); }) };
    expect(await requestUnlock(axios)).toBeNull();
    expect(getGrantToken()).toBeNull();
  });

  it('shares ONE prompt across concurrent callers', async () => {
    // A stock-take fires several requests at once; five stacked password dialogs
    // would be unusable.
    let prompts = 0;
    setUnlockPrompt(async () => { prompts += 1; return '1234'; });
    const axios = { post: vi.fn(async () => ({ data: { locked: true, token: 'g1', expiresAt: new Date(Date.now() + 60_000) } })) };

    const [a, b, c] = await Promise.all([requestUnlock(axios), requestUnlock(axios), requestUnlock(axios)]);
    expect(prompts).toBe(1);
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect([a, b, c]).toEqual(['g1', 'g1', 'g1']);
  });

  it('stores nothing when the lock was switched off meanwhile', async () => {
    setUnlockPrompt(async () => '1234');
    const axios = { post: vi.fn(async () => ({ data: { locked: false } })) };
    expect(await requestUnlock(axios)).toBeNull();
    expect(getGrantToken()).toBeNull();
  });

  it('does nothing when no prompt is installed rather than hanging', async () => {
    const axios = { post: vi.fn() };
    expect(await requestUnlock(axios)).toBeNull();
  });
});
