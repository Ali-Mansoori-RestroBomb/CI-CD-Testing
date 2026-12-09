import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getPhonePeToken, __clearTokenCache } from '../phonepeToken.js';

const cfg = { clientId: 'C', clientSecret: 'S', clientVersion: '1' };
const okResp = (token, expiresAt) => ({ ok: true, json: async () => ({ access_token: token, token_type: 'O-Bearer', expires_at: expiresAt }) });

beforeEach(() => __clearTokenCache());

describe('getPhonePeToken', () => {
  it('fetches then caches (one network call for two reads)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResp('tok1', 10_000));
    const a = await getPhonePeToken(cfg, { restaurantId: 'r1', now: 1000, fetchImpl });
    const b = await getPhonePeToken(cfg, { restaurantId: 'r1', now: 1100, fetchImpl });
    expect(a).toBe('tok1'); expect(b).toBe('tok1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('refreshes within 60s of expiry', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(okResp('tok1', 1000))
      .mockResolvedValueOnce(okResp('tok2', 5000));
    await getPhonePeToken(cfg, { restaurantId: 'r1', now: 100, fetchImpl });
    const b = await getPhonePeToken(cfg, { restaurantId: 'r1', now: 950, fetchImpl }); // within 60s of 1000
    expect(b).toBe('tok2');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it('sends form-encoded client_credentials', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResp('tok1', 10_000));
    await getPhonePeToken(cfg, { restaurantId: 'r1', now: 1000, fetchImpl });
    const [, opts] = fetchImpl.mock.calls[0];
    expect(opts.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(opts.body).toContain('grant_type=client_credentials');
    expect(opts.body).toContain('client_id=C');
  });
  it('throws on non-ok response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ message: 'bad creds' }) });
    await expect(getPhonePeToken(cfg, { restaurantId: 'r1', now: 1000, fetchImpl })).rejects.toThrow();
  });
});
