import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: {} })), post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })), delete: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../axiosInstance.js';
import * as api from '../ops.js';

describe('ops api client', () => {
  beforeEach(() => { axios.get.mockClear(); axios.post.mockClear(); axios.patch.mockClear(); axios.delete.mockClear(); });

  it('getOpsToday GETs with no params when no date is given', async () => {
    await api.getOpsToday('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/ops/today', { params: {} });
  });
  it('getOpsToday GETs with the date param when one is given', async () => {
    await api.getOpsToday('r1', '2026-08-12');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/ops/today', { params: { date: '2026-08-12' } });
  });
  it('tickOpsEntry POSTs the body to the run+task path', async () => {
    await api.tickOpsEntry('r1', 'run1', 'task1', { note: 'checked' });
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/ops/runs/run1/entries/task1', { note: 'checked' });
  });
  it('listOpsProcesses GETs the processes list', async () => {
    await api.listOpsProcesses('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/ops/processes');
  });
  it('createOpsProcess POSTs the body', async () => {
    await api.createOpsProcess('r1', { name: 'Daily operations' });
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/ops/processes', { name: 'Daily operations' });
  });
  it('updateOpsProcess PATCHes the named process', async () => {
    await api.updateOpsProcess('r1', 'p1', { isActive: false });
    expect(axios.patch).toHaveBeenCalledWith('/restaurants/r1/ops/processes/p1', { isActive: false });
  });
  it('deleteOpsProcess DELETEs the named process', async () => {
    await api.deleteOpsProcess('r1', 'p1');
    expect(axios.delete).toHaveBeenCalledWith('/restaurants/r1/ops/processes/p1');
  });

  it('uploadOpsPhoto POSTs multipart FormData with an explicit content-type', async () => {
    // Mock-level guard, cheap and fast: catches a regression where the header
    // override is simply deleted. Does NOT by itself prove the byte stream is
    // right — see ops.uploadPhoto.realAxios.test.js for that; a mocked
    // axios.post never runs axios's own transformRequest, so it cannot see
    // the bug that test is actually guarding against.
    const file = new File(['x'], 'opening.jpg', { type: 'image/jpeg' });
    await api.uploadOpsPhoto('r1', file);
    const [url, body, cfg] = axios.post.mock.calls[0];
    expect(url).toBe('/restaurants/r1/ops/photo');
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('file')).toBe(file);
    expect(cfg.headers['Content-Type']).toBe('multipart/form-data');
  });
});
