// client/src/pages/owner/spotmap/__tests__/useSpotMapData.fetch.test.js
import { renderHook, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [] })),
  },
}));

import axios from '../../../../api/axiosInstance.js';
import { useSpotMapData } from '../useSpotMapData.js';

beforeEach(() => {
  axios.get.mockReset();
  axios.get.mockResolvedValue({ data: [] });
});

describe('useSpotMapData fetch URLs', () => {
  it('fetches active-by-table (not tables/active-orders)', async () => {
    renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    const urls = axios.get.mock.calls.map((c) => c[0]);
    expect(urls).toContain('/restaurants/r1/orders/active-by-table');
    expect(urls).not.toContain('/restaurants/r1/tables/active-orders');
  });

  it('counter-orders call uses real statuses (received,preparing,ready) not "active"', async () => {
    renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    const counterCall = axios.get.mock.calls.find((c) => c[0] === '/restaurants/r1/orders');
    expect(counterCall).toBeTruthy();
    const params = counterCall[1]?.params || {};
    expect(params.status).toBe('received,preparing,ready');
    expect(params.status).not.toBe('active');
  });

  it('counter-orders call uses scope=counter (not orderType)', async () => {
    renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    const counterCall = axios.get.mock.calls.find((c) => c[0] === '/restaurants/r1/orders');
    expect(counterCall).toBeTruthy();
    const params = counterCall[1]?.params || {};
    expect(params.scope).toBe('counter');
  });
});
