import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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

/**
 * IMPORTANT #2 — a wedged hub must not hang the punch.
 *
 * The counter PC runs one event loop and does every store's printing on it. A long
 * Bluetooth print, a big readFileSync of a bundle file, thermal throttling — any of
 * them can stop it answering for a long time without ever refusing the connection.
 * A bare `fetch` waits for as long as that lasts: the tablet's punch never resolves,
 * the POS spins, and the fallback to the outbox never runs at all. `localAgent.js`
 * one file over has always done this right (3s), and spec §2b makes it a general
 * rule.
 *
 * 5 seconds, not 3: a punch is worth waiting longer for than a print. Safe only
 * because the outbox now drains back to the hub (Critical #1) — before that, giving
 * up early would have stranded the op instead of merely delaying it.
 */
describe('postOpToHub — a wedged hub cannot hang the till', () => {
  /** A hub that accepted the connection and then went quiet. Settles only on abort. */
  const wedgedHub = () => vi.fn((_url, opts) => new Promise((_resolve, reject) => {
    opts?.signal?.addEventListener?.('abort', () => reject(new Error('The operation was aborted')));
  }));

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('gives up after 5s and reports "could not reach the hub", so the caller can fall back', async () => {
    global.fetch = wedgedHub();
    const pending = postOpToHub({ clientOpId: 'c1' });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toBeNull();
  });

  it('does not give up early — at 4.9s it is still waiting for the hub', async () => {
    global.fetch = wedgedHub();
    let settled = false;
    const pending = postOpToHub({ clientOpId: 'c1' }).then((v) => { settled = true; return v; });
    await vi.advanceTimersByTimeAsync(4900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await expect(pending).resolves.toBeNull();
  });

  it('a hub that answers normally leaves no timer running behind it', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ seq: 1 }) }));
    await expect(postOpToHub({ clientOpId: 'c1' })).resolves.toEqual({ seq: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a refusal leaves no timer running behind it either', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: 'nope' }) }));
    await expect(postOpToHub({ clientOpId: 'c1' })).rejects.toBeInstanceOf(HubRefused);
    expect(vi.getTimerCount()).toBe(0);
  });
});
