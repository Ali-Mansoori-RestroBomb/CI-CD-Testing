/**
 * TDD test: Inventory Home (task tiles) — Task 1
 *
 * Mocks:
 *   - react-router-dom: useNavigate, Outlet (no-op)
 *   - api/inventory.js: getDashboard resolves { totalIngredients:86, lowStockCount:4, totalStockValue:48200 }
 *   - context/RestaurantContext.jsx: useRestaurant returns a minimal restaurant object
 *
 * Assertions:
 *   - "Take today's stock" tile renders
 *   - "Restock" tile renders and shows the low stock count "4"
 *   - "All stock", "Order supplies", "Recipes & mixes", "Reports" tiles render
 *   - No emoji characters in output
 *   - Clicking a tile calls navigate with the correct /inventory/<slug>
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// --- mocks ---

const mockNavigate = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  Outlet: () => null,
}));

vi.mock('../../../../api/inventory.js', () => ({
  getDashboard: vi.fn(() =>
    Promise.resolve({
      data: { totalIngredients: 86, lowStockCount: 4, totalStockValue: 48200 },
    })
  ),
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'rest-1',
    name: 'Test Cafe',
    flags: {},
  }),
}));

// --- test subject (import after mocks) ---

import InventoryHome from '../InventoryHome.jsx';

// ---------------------------------------------------------------------------

beforeEach(() => {
  mockNavigate.mockClear();
});

describe('InventoryHome tiles', () => {
  it('renders "Take today\'s stock" tile', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText("Take today's stock")).toBeDefined();
    });
  });

  it('renders "Restock" tile and shows low stock count 4', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText('Restock')).toBeDefined();
      expect(screen.getByText('4')).toBeDefined();
    });
  });

  it('renders "All stock" tile', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText('All stock')).toBeDefined();
    });
  });

  it('renders "Order supplies" tile', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText('Order supplies')).toBeDefined();
    });
  });

  it('renders "Recipes & mixes" tile', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText('Recipes & mixes')).toBeDefined();
    });
  });

  it('renders "Reports" tile', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText('Reports')).toBeDefined();
    });
  });

  it('clicking "Take today\'s stock" navigates to /inventory/take', async () => {
    render(<InventoryHome />);
    await waitFor(() => screen.getByText("Take today's stock"));
    fireEvent.click(screen.getByText("Take today's stock").closest('[role="button"], button, [data-tile]') || screen.getByText("Take today's stock").parentElement);
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/take');
  });

  it('clicking "Restock" navigates to /inventory/restock', async () => {
    render(<InventoryHome />);
    await waitFor(() => screen.getByText('Restock'));
    fireEvent.click(screen.getByText('Restock').closest('[role="button"], button, [data-tile]') || screen.getByText('Restock').parentElement);
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/restock');
  });

  it('clicking "All stock" navigates to /inventory/stock', async () => {
    render(<InventoryHome />);
    await waitFor(() => screen.getByText('All stock'));
    fireEvent.click(screen.getByText('All stock').closest('[role="button"], button, [data-tile]') || screen.getByText('All stock').parentElement);
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/stock');
  });

  it('clicking "Order supplies" navigates to /inventory/order', async () => {
    render(<InventoryHome />);
    await waitFor(() => screen.getByText('Order supplies'));
    fireEvent.click(screen.getByText('Order supplies').closest('[role="button"], button, [data-tile]') || screen.getByText('Order supplies').parentElement);
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/order');
  });

  it('clicking "Recipes & mixes" navigates to /inventory/recipes', async () => {
    render(<InventoryHome />);
    await waitFor(() => screen.getByText('Recipes & mixes'));
    fireEvent.click(screen.getByText('Recipes & mixes').closest('[role="button"], button, [data-tile]') || screen.getByText('Recipes & mixes').parentElement);
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/recipes');
  });

  it('clicking "Reports" navigates to /inventory/reports', async () => {
    render(<InventoryHome />);
    await waitFor(() => screen.getByText('Reports'));
    fireEvent.click(screen.getByText('Reports').closest('[role="button"], button, [data-tile]') || screen.getByText('Reports').parentElement);
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/reports');
  });

  it('contains no emoji characters in rendered output', async () => {
    const { container } = render(<InventoryHome />);
    await waitFor(() => screen.getByText("Take today's stock"));
    // Emoji regex: ranges for common emoji blocks
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(container.textContent)).toBe(false);
  });
});
