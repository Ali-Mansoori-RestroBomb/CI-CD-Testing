import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn().mockResolvedValue({
      data: {
        restaurant: { _id: 'r7', name: 'Sharma Dhaba', owner: { phone: '9876543210' }, plan: {} },
        stats: {},
        recentOrders: [],
      },
    }),
  },
}));
vi.mock('../../../components/superadmin/DynoIntegrationPanel.jsx', () => ({ default: () => null }));
vi.mock('../FlagsCard.jsx', () => ({ default: () => null }));
vi.mock('../menuExtraction/MenuImportTab.jsx', () => ({ default: () => null }));
vi.mock('../quickCreate/ResetOwnerPasswordButton.jsx', () => ({
  default: ({ restaurantId }) => <div data-testid="reset">{restaurantId}</div>,
}));
import RestaurantDetailPage from '../RestaurantDetailPage.jsx';

describe('RestaurantDetailPage overview', () => {
  it('offers Reset owner password for the store', async () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/restaurants/r7']}>
        <Routes><Route path="/superadmin/restaurants/:id" element={<RestaurantDetailPage />} /></Routes>
      </MemoryRouter>,
    );
    expect((await screen.findByTestId('reset')).textContent).toBe('r7');
  });
});
