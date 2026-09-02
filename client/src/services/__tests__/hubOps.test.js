import { describe, it, expect, vi, beforeEach } from 'vitest';
import { postOpToHub } from '../hubOps.js';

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
