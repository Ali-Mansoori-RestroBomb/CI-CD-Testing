import { vi, test, expect, beforeEach } from 'vitest';
import { claimPairing, uploadExport, pollImport } from '../api';

beforeEach(() => { vi.restoreAllMocks(); });

test('claimPairing posts code + agentId, returns token + serverUrl', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, json: async () => ({ token: 'tok', serverUrl: 'https://api.x' }),
  });
  vi.stubGlobal('fetch', fetchMock);

  const res = await claimPairing('https://api.x', { code: 'ABC-DEF', agentId: 'a1', version: '1.0.0' });
  expect(res.token).toBe('tok');
  const [url, opts] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.x/api/v1/connect-agent/pair/claim');
  expect(JSON.parse(opts.body)).toMatchObject({ code: 'ABC-DEF', agentId: 'a1', platform: 'chrome' });
});

test('claimPairing throws on non-ok', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ code: 'AGENT_PAIRING_INVALID' }) }));
  await expect(claimPairing('https://api.x', { code: 'X', agentId: 'a', version: '1' })).rejects.toThrow(/AGENT_PAIRING_INVALID/);
});

test('uploadExport posts multipart with the agent token header', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ importId: 'imp1', status: 'parsing' }) });
  vi.stubGlobal('fetch', fetchMock);

  const env = { entity: 'orders' as const, filename: 'orders.csv', mime: 'text/csv', bytesBase64: btoa('a,b\n1,2'), capturedAt: 1 };
  const res = await uploadExport({ token: 't', serverUrl: 'https://api.x', agentId: 'a', pairedAt: 0 }, [env]);
  expect(res.importId).toBe('imp1');
  const [url, opts] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.x/api/v1/connect/agent/imports');
  expect(opts.headers['X-Connect-Agent-Token']).toBe('t');
  expect(opts.body).toBeInstanceOf(FormData);
});

test('pollImport GETs status with the agent token header', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'completed', counts: { ordersIngested: 5 } }) });
  vi.stubGlobal('fetch', fetchMock);
  const out = await pollImport({ token: 't', serverUrl: 'https://api.x', agentId: 'a', pairedAt: 0 }, 'imp1');
  expect(out.status).toBe('completed');
  const [url, opts] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.x/api/v1/connect/agent/imports/imp1');
  expect(opts.headers['X-Connect-Agent-Token']).toBe('t');
});
