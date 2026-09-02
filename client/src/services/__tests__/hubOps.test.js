import { describe, it, expect, vi, beforeEach } from 'vitest';
import { postOpToHub, HubRefused } from '../hubOps.js';

describe('hubOps', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('posts the op envelope unchanged', async () => {
    let sent = null;
    global.fetch = vi.fn(async (_u, opts) => { sent = JSON.parse(opts.body); return { ok: true, json: async () => ({ seq: 1 }) }; });
    const op = { clientOpId: 'c1', opType: 'create_order', ref: 'A-1', deviceId: 'd1', payload: { items: [] } };
    await postOpToHub(op);
    expect(sent).toEqual(op);
  });

  it('sends credentials so the hub session cookie travels', async () => {
    let opts = null;
    global.fetch = vi.fn(async (_u, o) => { opts = o; return { ok: true, json: async () => ({ seq: 1 }) }; });
    await postOpToHub({ clientOpId: 'c1' });
    expect(opts.credentials).toBe('include');
  });

  it('returns null rather than throwing when the hub refuses', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: 'bad' }) }));
    await expect(postOpToHub({ clientOpId: 'c1' })).resolves.toBeNull();
  });

  it('returns null rather than throwing when the hub is unreachable', async () => {
    global.fetch = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    await expect(postOpToHub({ clientOpId: 'c1' })).resolves.toBeNull();
  });
});

/**
 * Fix-round IMPORTANT 1: a refusal (this device/role may not write on the hub) and a
 * failure (the hub is unreachable) are different questions with different answers.
 * Conflating them made a permanent refusal look like a transient failure — it fell
 * back to IndexedDB, and `syncNow()` later retried it against the CLOUD's replay
 * route (a different server from the one that refused it) up to the attempt cap
 * before dead-lettering, with the staff member never told why. A refusal must be
 * distinguishable so the caller does NOT queue it, and so the error reaches the
 * screen that attempted the write.
 */
describe('hubOps — refusal vs failure', () => {
  it('throws HubRefused on 403 rather than returning null — a role refusal is not "unreachable"', async () => {
    global.fetch = vi.fn(async () => ({
      ok: false, status: 403, json: async () => ({ error: "role 'custom' cannot punch or print orders on the hub" }),
    }));
    await expect(postOpToHub({ clientOpId: 'c1' })).rejects.toBeInstanceOf(HubRefused);
  });

  it('throws HubRefused on 401 — a dead hub session is not "unreachable" either', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: 'Not signed in' }) }));
    await expect(postOpToHub({ clientOpId: 'c1' })).rejects.toBeInstanceOf(HubRefused);
  });

  it('carries the hub\'s own message where every screen\'s .catch already looks for it', async () => {
    global.fetch = vi.fn(async () => ({
      ok: false, status: 403, json: async () => ({ error: "role 'custom' cannot punch or print orders on the hub" }),
    }));
    try {
      await postOpToHub({ clientOpId: 'c1' });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(HubRefused);
      // The dashboard's dominant catch convention (RoomsPage.jsx, OnboardingWizard.jsx,
      // MenuIntelligencePage.jsx, ...) is `err.response?.data?.error || 'fallback'` —
      // shaped like an axios error so every one of those keeps working unmodified.
      expect(err.response.status).toBe(403);
      expect(err.response.data.error).toBe("role 'custom' cannot punch or print orders on the hub");
      expect(err.message).toBe("role 'custom' cannot punch or print orders on the hub");
    }
  });

  it('a 403 with no JSON body still refuses cleanly rather than throwing something unrelated', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => { throw new Error('no body'); } }));
    await expect(postOpToHub({ clientOpId: 'c1' })).rejects.toBeInstanceOf(HubRefused);
  });

  it('still returns null (not HubRefused) for a non-auth failure like 400 or 503', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: 'The hub has no op-log yet' }) }));
    await expect(postOpToHub({ clientOpId: 'c1' })).resolves.toBeNull();
  });
});
