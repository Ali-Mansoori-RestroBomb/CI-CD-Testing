// client/src/pages/owner/spotmap/__tests__/useSpotMapDataRefreshPromise.test.js
//
// SpotMapPage hands `refresh` straight to usePullToRefresh. refresh() awaited only the
// cache-first paint and left the network revalidate fire-and-forget, so the promise the
// gesture raced against its 10s cap resolved almost immediately — the arrow settled on
// the 400ms floor while the four real requests were still out. That is the "done,
// nothing new" flash the feature exists to prevent, on the busiest screen we ship.
//
// A separate file from useSpotMapData.fetch.test.js on purpose: that one stubs neither
// offlineDb nor offlineCache and so blows up on happy-dom's missing `indexedDB` (a
// pre-existing failure, not this branch's). Here both are stubbed so the assertion is
// about the promise and nothing else.
import { renderHook, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })) },
}));
vi.mock('../../../../services/offlineDb.js', () => ({ idbAll: vi.fn(() => Promise.resolve([])) }));
vi.mock('../../../../services/offlineCache.js', () => ({ readCache: vi.fn(() => Promise.resolve(null)) }));

import axios from '../../../../api/axiosInstance.js';
import { readCache } from '../../../../services/offlineCache.js';
import { useSpotMapData } from '../useSpotMapData.js';

beforeEach(() => {
  axios.get.mockReset();
  axios.get.mockResolvedValue({ data: [] });
  readCache.mockReset();
  readCache.mockResolvedValue(null);
});

describe('useSpotMapData.refresh — what the pull gesture awaits', () => {
  it('resolves only once the network revalidate has landed', async () => {
    const { result } = renderHook(() => useSpotMapData('r1'));
    await waitFor(() => expect(axios.get).toHaveBeenCalled());

    let release;
    const inFlight = new Promise((r) => { release = r; });
    axios.get.mockReturnValue(inFlight);

    let settled = false;
    const returned = result.current.refresh();
    expect(typeof returned?.then).toBe('function');
    returned.then(() => { settled = true; });

    // Past the cache-first half (readCache resolves null here, so no paint) and well
    // into the revalidate.
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);

    release({ data: [] });
    await waitFor(() => expect(settled).toBe(true));
  });

  it('still paints from cache before the network answers', async () => {
    // The point of the fix is only WHEN the returned promise settles. The cache-first
    // paint must still land first, or a till on a slow link loses its instant render.
    readCache.mockImplementation((url) =>
      Promise.resolve(String(url).includes('/menu/order-items') ? [{ _id: 'm1', name: 'Cached Chai' }] : [])
    );
    let release;
    axios.get.mockReturnValue(new Promise((r) => { release = r; }));

    const { result } = renderHook(() => useSpotMapData('r1'));

    // Painted from cache while every network request is still outstanding.
    await waitFor(() => expect(result.current.menu).toEqual([{ _id: 'm1', name: 'Cached Chai' }]));
    expect(result.current.loading).toBe(false);
    release({ data: [] });
  });
});
