// Tests for dish-scoped discount itemIds (Part A)
// TDD: write failing tests first, then implement the feature
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';

// Mock axios
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

// Mock auth store
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest-1' } }),
}));

// Mock plans
vi.mock('../../../config/plans.js', () => ({
  hasPlanFeature: vi.fn().mockReturnValue(false),
}));

// Mock AIOffersCard
vi.mock('../../../components/owner/AIOffersCard.jsx', () => ({
  default: () => null,
}));

import axios from '../../../api/axiosInstance.js';

const NOW = Date.now();
const YESTERDAY = new Date(NOW - 86400000).toISOString();
const TOMORROW = new Date(NOW + 86400000).toISOString();

const MENU_ITEMS = [
  { _id: 'item-1', id: 'item-1', name: 'Cappuccino', price: 180 },
  { _id: 'item-2', id: 'item-2', name: 'Latte', price: 220 },
  { _id: 'item-3', id: 'item-3', name: 'Espresso', price: 120 },
];

// An existing scoped offer (itemIds already set) for edit prefill tests
const SCOPED_OFFER = {
  _id: 'offer-scoped',
  label: 'Coffee Discount',
  type: 'percentage',
  value: 15,
  isActive: true,
  startAt: YESTERDAY,
  endAt: TOMORROW,
  itemIds: ['item-1', 'item-2'],
  comboItems: [],
};

// An existing unscoped offer (no itemIds)
const UNSCOPED_OFFER = {
  _id: 'offer-unscoped',
  label: 'Flat 10%',
  type: 'percentage',
  value: 10,
  isActive: true,
  startAt: YESTERDAY,
  endAt: TOMORROW,
  comboItems: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  axios.get.mockImplementation((url) => {
    if (url.includes('/offers')) return Promise.resolve({ data: { offers: [SCOPED_OFFER, UNSCOPED_OFFER] } });
    if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
    if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
    if (url.includes('/menu/items')) return Promise.resolve({ data: { items: MENU_ITEMS } });
    return Promise.resolve({ data: {} });
  });
  axios.post.mockResolvedValue({ data: {} });
  axios.patch.mockResolvedValue({ data: {} });
});

describe('dish-scoped itemIds — form "Applies to" control', () => {
  it('shows "Applies to" section in the offer modal for percentage offer type', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    // Open the add offer form — click the PageHeader button (first one on page)
    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    // The modal has a form; find "Applies to" within the modal dialog
    await waitFor(() => {
      // The "Applies to" heading in the form section
      expect(screen.getAllByText(/Applies to/i).length).toBeGreaterThan(0);
    });
    // Verify the radio controls are present
    expect(screen.getByLabelText(/Specific dishes/i)).toBeInTheDocument();
  });

  it('shows "Applies to" control for fixed offer type', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    // Change type to fixed
    await waitFor(() => screen.getByLabelText('Type'));
    const typeSelect = screen.getByLabelText('Type');
    fireEvent.change(typeSelect, { target: { value: 'fixed' } });

    // Radio for "Specific dishes" should be present
    await waitFor(() => {
      expect(screen.getByLabelText(/Specific dishes/i)).toBeInTheDocument();
    });
  });

  it('does NOT show "Specific dishes" radio for combo type', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));
    const typeSelect = screen.getByLabelText('Type');
    fireEvent.change(typeSelect, { target: { value: 'combo' } });

    // "Specific dishes" radio should NOT exist in the form (combo uses comboItems)
    await waitFor(() => {
      expect(screen.queryByLabelText(/Specific dishes/i)).not.toBeInTheDocument();
    });
  });

  it('posts itemIds when "Specific dishes" mode and two items selected on percentage offer', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    // Wait for form to appear
    await waitFor(() => screen.getByLabelText('Type'));

    // Fill label
    const labelInput = screen.getByPlaceholderText(/e.g. 20% off above/i);
    fireEvent.change(labelInput, { target: { value: 'Coffee special' } });

    // Fill start/end
    const startInput = screen.getByLabelText('Start');
    const endInput = screen.getByLabelText('End');
    fireEvent.change(startInput, { target: { value: '2026-01-01T00:00' } });
    fireEvent.change(endInput, { target: { value: '2026-12-31T23:59' } });

    // Select "Specific dishes"
    const specificRadio = screen.getByLabelText(/Specific dishes/i);
    fireEvent.click(specificRadio);

    // Wait for the dish selector to appear
    await waitFor(() => {
      expect(screen.getByLabelText(/Add dish/i)).toBeInTheDocument();
    });

    // Add item-1
    const addDishSelect = screen.getByLabelText(/Add dish/i);
    fireEvent.change(addDishSelect, { target: { value: 'item-1' } });

    // Add item-2
    fireEvent.change(addDishSelect, { target: { value: 'item-2' } });

    // Submit — use getAllByRole to get the modal's submit button
    const submitBtns = screen.getAllByRole('button', { name: /Add offer/i });
    // The form submit button is the last "Add offer" button
    fireEvent.click(submitBtns[submitBtns.length - 1]);

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/offers'),
        expect.objectContaining({
          itemIds: ['item-1', 'item-2'],
          type: 'percentage',
        }),
      );
    });
  });

  it('posts NO itemIds when "All items" mode (default)', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));

    // Fill required fields
    const labelInput = screen.getByPlaceholderText(/e.g. 20% off above/i);
    fireEvent.change(labelInput, { target: { value: 'All items deal' } });

    const startInput = screen.getByLabelText('Start');
    const endInput = screen.getByLabelText('End');
    fireEvent.change(startInput, { target: { value: '2026-01-01T00:00' } });
    fireEvent.change(endInput, { target: { value: '2026-12-31T23:59' } });

    // "All items" is default — don't change anything
    // Submit
    const submitBtns = screen.getAllByRole('button', { name: /Add offer/i });
    fireEvent.click(submitBtns[submitBtns.length - 1]);

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/offers'),
        expect.not.objectContaining({ itemIds: expect.anything() }),
      );
    });
  });

  it('prefills "Specific dishes" mode and selected items when editing a scoped offer', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    // Wait for the offer cards to load
    await waitFor(() => {
      expect(screen.getByText('Coffee Discount')).toBeInTheDocument();
    });

    // Click Edit on the scoped offer
    const editBtn = screen.getByRole('button', { name: /Edit offer Coffee Discount/i });
    fireEvent.click(editBtn);

    // "Specific dishes" radio should be checked
    await waitFor(() => {
      const specificRadio = screen.getByLabelText(/Specific dishes/i);
      expect(specificRadio).toBeChecked();
    });

    // Cappuccino and Latte chips should be visible inside the form (modal area)
    // They appear as chip spans within the scope picker
    const cappChips = screen.getAllByText('Cappuccino');
    expect(cappChips.length).toBeGreaterThan(0);
    const latteChips = screen.getAllByText('Latte');
    expect(latteChips.length).toBeGreaterThan(0);
  });

  it('renders scoped dish chips on the offer card for a scoped offer', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => {
      expect(screen.getByText('Coffee Discount')).toBeInTheDocument();
    });

    // Should show "Applies to:" on at least one card
    const appliesToLabels = screen.getAllByText(/Applies to:/i);
    expect(appliesToLabels.length).toBeGreaterThan(0);

    // Cappuccino and Latte chips should appear (in the card for Coffee Discount)
    expect(screen.getAllByText('Cappuccino').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Latte').length).toBeGreaterThan(0);
  });

  it('shows "All items" on the unscoped offer card', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => {
      expect(screen.getByText('Flat 10%')).toBeInTheDocument();
    });

    // "All items" text appears as the scope label for the unscoped offer
    expect(screen.getAllByText(/All items/i).length).toBeGreaterThan(0);
  });
});
