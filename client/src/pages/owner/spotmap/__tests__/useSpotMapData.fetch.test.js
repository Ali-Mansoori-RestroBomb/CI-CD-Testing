// client/src/pages/owner/spotmap/__tests__/useSpotMapData.fetch.test.js
// E7: counter-orders fetch removed — useSpotMapData now fetches 4 endpoints (added offers).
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

  it('fetches exactly 4 endpoints: active-by-table, menu/order-items, frequent-items, offers', async () => {
    renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(4));
    const urls = axios.get.mock.calls.map((c) => c[0]);
    expect(urls).toContain('/restaurants/r1/orders/active-by-table');
    expect(urls).toContain('/restaurants/r1/menu/order-items');
    expect(urls).toContain('/restaurants/me/frequent-items');
    expect(urls).toContain('/restaurants/r1/offers?activeOnly=true');
  });

  it('exposes offers array from the hook — unwraps the { offers } response envelope', async () => {
    const fakeOffers = [{ _id: 'o1', label: 'Happy Hour', type: 'percentage' }];
    axios.get.mockImplementation((url) => {
      if (url === '/restaurants/r1/offers?activeOnly=true') {
        // GET /offers returns { offers: [...] } — NOT a bare array
        return Promise.resolve({ data: { offers: fakeOffers } });
      }
      return Promise.resolve({ data: [] });
    });
    const { result } = renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(result.current.offers).toEqual(fakeOffers));
  });

  it('exposes offers as [] when the offers fetch fails', async () => {
    axios.get.mockImplementation((url) => {
      if (url === '/restaurants/r1/offers?activeOnly=true') {
        return Promise.reject(new Error('network error'));
      }
      return Promise.resolve({ data: [] });
    });
    const { result } = renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.offers).toEqual([]);
  });
});
