// Flash POS lanes must only show TODAY's counter orders.
//
// Regression: the lanes originally fetched with no date filter, so every counter
// order the store had ever taken that was not marked `served` piled up — the
// paid-waiting lane showed tokens 180 hours old. Settled days ago is not "waiting
// for pickup".
import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: {
      fastPos: {}, categoryColors: {}, discounts: [], charges: [],
      fastOrderMode: 'takeaway',
      timezone: 'Asia/Kolkata',
      businessDayStart: '00:00',
    },
    paymentConfig: { upiId: null },
  }),
}));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({ tables: [], menu: [], favorites: [], offers: [], loading: false, refresh: vi.fn() }),
  };
});
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn() },
}));

import axios from '../../../../api/axiosInstance.js';
import SpotMapPage from '../SpotMapPage.jsx';

const counterCall = () =>
  axios.get.mock.calls.find(([, cfg]) => cfg?.params?.scope === 'counter');

describe('Flash POS lanes are scoped to the business day', () => {
  it('sends startDate and endDate on the counter fetch', async () => {
    axios.get.mockClear();
    render(<SpotMapPage />);

    await waitFor(() => expect(counterCall()).toBeTruthy());
    const { params } = counterCall()[1];
    expect(params.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(params.endDate).toBe(params.startDate);
  });

  it('asks for today, not an open-ended history', async () => {
    axios.get.mockClear();
    render(<SpotMapPage />);

    await waitFor(() => expect(counterCall()).toBeTruthy());
    const { params } = counterCall()[1];
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    expect(params.startDate).toBe(today);
  });

  it('still asks for live statuses only', async () => {
    axios.get.mockClear();
    render(<SpotMapPage />);

    await waitFor(() => expect(counterCall()).toBeTruthy());
    const { params } = counterCall()[1];
    expect(params.status).toBe('received,preparing,ready,served');
  });
});
