// client/src/pages/owner/spotmap/__tests__/SpotMapPage.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

// SpotMapPage now uses useSearchParams — provide a no-op stub so the component
// renders without a real Router context in unit tests.
vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
  };
});

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [], fastOrderMode: 'dine_in' },
    paymentConfig: { upiId: null },
  }),
}));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({
      tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }],
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    }),
  };
});
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn() },
}));

import SpotMapPage from '../SpotMapPage.jsx';

describe('SpotMapPage', () => {
  it('renders the spot grid by default (no Spot/Counter toggle)', async () => {
    render(<SpotMapPage />);
    // No Counter mode toggle button
    expect(screen.queryByRole('button', { name: /counter/i })).toBeNull();
    // Spot tile renders
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());
    // Add spot button present
    expect(screen.getByRole('button', { name: /add spot/i })).toBeInTheDocument();
    // Parked button present
    expect(screen.getByRole('button', { name: /parked/i })).toBeInTheDocument();
  });

  it('locks body scroll while mounted and restores it on unmount', async () => {
    document.body.style.overflow = '';
    const { unmount } = render(<SpotMapPage />);
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
  });
});
