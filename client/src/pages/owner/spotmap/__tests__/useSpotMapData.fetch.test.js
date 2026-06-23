// client/src/pages/owner/spotmap/__tests__/useSpotMapData.fetch.test.js
// E7: counter-orders fetch removed — useSpotMapData now only fetches 3 endpoints.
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

  it('does NOT fetch counter orders (E7: counter lane removed)', async () => {
    renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    // The counter-orders endpoint should not be called
    const counterCall = axios.get.mock.calls.find((c) => c[0] === '/restaurants/r1/orders');
    expect(counterCall).toBeFalsy();
  });

  it('fetches exactly 3 endpoints: active-by-table, menu/items, frequent-items', async () => {
    renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(3));
    const urls = axios.get.mock.calls.map((c) => c[0]);
    expect(urls).toContain('/restaurants/r1/orders/active-by-table');
    expect(urls).toContain('/restaurants/r1/menu/items');
    expect(urls).toContain('/restaurants/me/frequent-items');
  });
});
