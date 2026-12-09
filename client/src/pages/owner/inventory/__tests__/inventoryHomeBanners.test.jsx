/**
 * TDD test: InventoryHome — alert + offer-suggestion banners (Task 7)
 *
 * Stubs InventoryAlertBanner + InventoryOfferSuggestions so the test is
 * decoupled from the brain API; asserts both render with restaurantId.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const RESTAURANT_ID = 'rest-abc';

// --- stubs for the two banner components ---

vi.mock('../../../../components/owner/InventoryAlertBanner.jsx', () => ({
  default: ({ restaurantId }) => (
    <div data-testid="inv-alert-banner" data-rid={restaurantId}>
      1 critical inventory alert
    </div>
  ),
}));

vi.mock('../../InventoryPage.jsx', () => ({
  InventoryOfferSuggestions: ({ restaurantId }) => (
    <div data-testid="inv-offer-suggestions" data-rid={restaurantId}>
      AI Offer Suggestions
    </div>
  ),
}));

// --- other required mocks ---

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  Outlet: () => null,
}));

vi.mock('../../../../api/inventory.js', () => ({
  getDashboard: vi.fn(() =>
    Promise.resolve({
      data: { totalIngredients: 12, lowStockCount: 0, totalStockValue: 0 },
    })
  ),
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: RESTAURANT_ID,
    name: 'Test Cafe',
    flags: {},
  }),
}));

// --- subject (import after mocks) ---

import InventoryHome from '../InventoryHome.jsx';

// ---------------------------------------------------------------------------

describe('InventoryHome banners', () => {
  it('renders InventoryAlertBanner with restaurantId', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      const el = screen.getByTestId('inv-alert-banner');
      expect(el).toBeDefined();
      expect(el.dataset.rid).toBe(RESTAURANT_ID);
    });
  });

  it('renders InventoryOfferSuggestions with restaurantId', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      const el = screen.getByTestId('inv-offer-suggestions');
      expect(el).toBeDefined();
      expect(el.dataset.rid).toBe(RESTAURANT_ID);
    });
  });

  it('renders "AI Offer Suggestions" text from the offer banner', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText('AI Offer Suggestions')).toBeDefined();
    });
  });

  it('renders critical inventory alert text from the alert banner', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText('1 critical inventory alert')).toBeDefined();
    });
  });
});
