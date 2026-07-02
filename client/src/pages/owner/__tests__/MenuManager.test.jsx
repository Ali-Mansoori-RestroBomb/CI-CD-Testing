import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const ITEMS = [
  { _id: 'a', name: 'Paneer Tikka', category: 'Starters', price: 220, isVeg: true, isAvailable: true, availabilityMode: 'auto', priceVariants: [] },
  { _id: 'b', name: 'Dal Makhani', category: 'Mains', price: 240, isVeg: true, isAvailable: true, availabilityMode: 'auto', priceVariants: [] },
];

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url.includes('/menu/categories')) return Promise.resolve({ data: ['Starters', 'Mains'] });
      if (url.includes('/menu/items')) return Promise.resolve({ data: ITEMS });
      if (url.includes('/inventory/preparations')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ _id: 'r1', segment: 'restro', plan: { tier: 'growth', isActive: true }, settings: {} }) }));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../config/plans.js', () => ({ hasPlanFeature: () => true }));

import MenuManager from '../MenuManager.jsx';
import { MemoryRouter } from 'react-router-dom';

const renderPage = () => render(<MemoryRouter><MenuManager /></MemoryRouter>);
beforeEach(() => vi.clearAllMocks());

describe('MenuManager', () => {
  it('groups items into category sections', async () => {
    renderPage();
    expect(await screen.findByText('Paneer Tikka')).toBeInTheDocument();
    // Scope to the section heading — the toolbar's category filter also lists these names as <option>s.
    expect(screen.getByRole('heading', { name: 'Starters' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mains' })).toBeInTheDocument();
  });

  it('collapses a section', async () => {
    renderPage();
    await screen.findByText('Paneer Tikka');
    await userEvent.click(screen.getByRole('button', { name: /starters/i }));
    await waitFor(() => expect(screen.queryByText('Paneer Tikka')).toBeNull());
  });

  it('opens the drawer on Add item', async () => {
    renderPage();
    await screen.findByText('Paneer Tikka');
    await userEvent.click(screen.getByRole('button', { name: /add item/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
