import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

import axios from '../axiosInstance.js';
import * as api from '../voiceEnroll.js';

beforeEach(() => { axios.get.mockReset(); axios.post.mockReset(); axios.delete.mockReset(); });

test('listEnrollments GETs and returns the array', async () => {
  axios.get.mockResolvedValue({ data: { enrollments: [{ id: 'a', label: 'Owner' }] } });
  const r = await api.listEnrollments();
  expect(axios.get).toHaveBeenCalledWith('/restaurants/me/voice/enrollments');
  expect(r[0].label).toBe('Owner');
});

test('saveEnrollment POSTs label + plain-array vector + dim', async () => {
  axios.post.mockResolvedValue({ data: { id: 'x' } });
  const r = await api.saveEnrollment({ label: 'Owner', vector: Float32Array.from([0.1, 0.2]), dim: 2 });
  const [url, body] = axios.post.mock.calls[0];
  expect(url).toBe('/restaurants/me/voice/enrollments');
  expect(body.label).toBe('Owner');
  expect(body.dim).toBe(2);
  expect(Array.isArray(body.vector)).toBe(true);
  expect(body.vector).toHaveLength(2);
  expect(body.staffId).toBe(null);
  expect(r.id).toBe('x');
});

test('deleteEnrollment DELETEs the id path', async () => {
  axios.delete.mockResolvedValue({ data: { ok: true } });
  await api.deleteEnrollment('abc');
  expect(axios.delete).toHaveBeenCalledWith('/restaurants/me/voice/enrollments/abc');
});
