import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

import axios from '../axiosInstance.js';
import * as connect from '../connect.js';

beforeEach(() => {
  axios.get.mockReset();
  axios.post.mockReset();
  axios.delete.mockReset();
});

test('acceptConsent posts the right body', async () => {
  axios.post.mockResolvedValue({ data: { ok: true, next: '/connect/import' } });
  const res = await connect.acceptConsent({ type: 'dpa', version: 'v0.1' });
  expect(axios.post).toHaveBeenCalledWith('/connect/consent', { type: 'dpa', version: 'v0.1' });
  expect(res.next).toBe('/connect/import');
});

test('uploadImport posts multipart form data', async () => {
  axios.post.mockResolvedValue({ data: { importId: 'imp_1', status: 'parsing' } });
  const files = [new File(['a,b\n1,2'], 'orders.csv', { type: 'text/csv' })];
  const res = await connect.uploadImport(files);
  expect(axios.post).toHaveBeenCalledTimes(1);
  const [url, body, opts] = axios.post.mock.calls[0];
  expect(url).toBe('/connect/imports');
  expect(body).toBeInstanceOf(FormData);
  expect(opts.headers['Content-Type']).toBe('multipart/form-data');
  expect(res.importId).toBe('imp_1');
});

test('getImport returns import status', async () => {
  axios.get.mockResolvedValue({ data: { status: 'completed', counts: { ordersIngested: 100 } } });
  const out = await connect.getImport('imp_1');
  expect(axios.get).toHaveBeenCalledWith('/connect/imports/imp_1');
  expect(out.status).toBe('completed');
});

test('getFirstPulse returns the pulse object', async () => {
  axios.get.mockResolvedValue({ data: { revenueTotal: 1000, orderCount: 50 } });
  const out = await connect.getFirstPulse();
  expect(axios.get).toHaveBeenCalledWith('/connect/first-pulse');
  expect(out.revenueTotal).toBe(1000);
});
