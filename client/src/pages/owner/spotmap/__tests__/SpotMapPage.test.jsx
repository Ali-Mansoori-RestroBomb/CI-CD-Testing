// client/src/pages/owner/spotmap/__tests__/SpotMapPage.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return { ...actual, useSpotMapData: () => ({ tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }], menu: [], favorites: [], counterOrders: [], loading: false, refresh: vi.fn() }) };
});
import SpotMapPage from '../SpotMapPage.jsx';

describe('SpotMapPage', () => {
  it('renders the mode toggle and the spot grid by default', async () => {
    render(<SpotMapPage />);
    expect(screen.getByRole('button', { name: /counter/i })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());
  });
});
