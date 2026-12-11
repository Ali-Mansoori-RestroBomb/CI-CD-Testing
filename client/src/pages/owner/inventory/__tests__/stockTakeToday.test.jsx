/**
 * TDD test: StockTakeToday (daily stock-take screen) — Task 2
 *
 * Submit path: daily-stock register (DailyStockTab pattern)
 *   - GET  /restaurants/:rid/inventory/daily-stock/:date  → loads items with systemExpected
 *   - PATCH /restaurants/:rid/inventory/daily-stock/:date → auto-save on blur
 *   - POST  /restaurants/:rid/inventory/daily-stock/:date/submit → final submit
 *
 * Mocks:
 *   - react-router-dom: useNavigate, useParams (rid = 'rest-1')
 *   - api/axiosInstance.js: GET returns 2 items in one category, POST submit resolves
 *   - context/RestaurantContext.jsx: useRestaurant returns minimal restaurant
 *   - store/authStore.js: useAuthStore returns owner user
 *   - config/plans.js: hasPlanFeature returns false (brain off for simplicity)
 *
 * Assertions (from brief):
 *   1. Items grouped by category each show "should be ≈ <expected>"
 *   2. Each item has a count input
 *   3. A count ≠ expected shows a variance chip (amber/red)
 *   4. A differing count surfaces a reason picker (select control)
 *   5. Submit calls POST to /inventory/daily-stock/<date>/submit
 *   6. Progress footer shows "1 of 2 counted" when only one input filled
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

/* ─── mocks ─────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({ restaurantId: 'rest-1' }),
}));

// Axios mock — intercepts GET and POST by URL pattern
const mockAxiosGet = vi.fn();
const mockAxiosPatch = vi.fn();
const mockAxiosPost = vi.fn();

const TODAY = new Date().toISOString().slice(0, 10);

const MOCK_RECORD = {
  _id: 'rec-1',
  status: 'draft',
  date: TODAY,
  entries: [
    {
      ingredientId: 'ing-1',
      ingredientName: 'Tomato',
      ingredientUnit: 'kg',
      categoryId: 'cat-1',
      openingStock: 10,
      closingStock: null,
      systemExpected: 8,
      variance: null,
      varianceReason: null,
    },
    {
      ingredientId: 'ing-2',
      ingredientName: 'Onion',
      ingredientUnit: 'kg',
      categoryId: 'cat-1',
      openingStock: 5,
      closingStock: null,
      systemExpected: 4,
      variance: null,
      varianceReason: null,
    },
  ],
  categories: [{ _id: 'cat-1', name: 'Vegetables', sortOrder: 1 }],
};

vi.mock('../../../../api/axiosInstance.js', () => {
  return {
    default: {
      get: (...args) => mockAxiosGet(...args),
      patch: (...args) => mockAxiosPatch(...args),
      post: (...args) => mockAxiosPost(...args),
    },
  };
});

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'rest-1', name: 'Test Cafe', flags: {} }),
}));

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: 'owner' } }),
}));

vi.mock('../../../../config/plans.js', () => ({
  hasPlanFeature: () => false,
}));

/* ─── import subject after mocks ─────────────────────────────────────────── */

import StockTakeToday from '../StockTakeToday.jsx';

/* ─── helpers ────────────────────────────────────────────────────────────── */

function setup() {
  mockAxiosGet.mockResolvedValue({ data: structuredClone(MOCK_RECORD) });
  mockAxiosPatch.mockResolvedValue({ data: {} });
  mockAxiosPost.mockResolvedValue({ data: {} });
  return render(<StockTakeToday />);
}

beforeEach(() => {
  vi.clearAllMocks();
});

/* ─── tests ─────────────────────────────────────────────────────────────── */

describe('StockTakeToday', () => {
  it('renders items grouped under their category with the current ("In stock") amount', async () => {
    setup();
    await waitFor(() => {
      // Category header
      expect(screen.getByText('Vegetables')).toBeDefined();
      // Current-stock hints for both items
      expect(screen.getAllByText(/In stock: 8/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/In stock: 4/).length).toBeGreaterThan(0);
    });
  });

  it('renders a count input for each item', async () => {
    setup();
    await waitFor(() => {
      // Both items should have an input (placeholder "0" or labeled)
      const inputs = screen.getAllByRole('spinbutton');
      expect(inputs.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('shows a variance chip when count differs from expected', async () => {
    setup();
    await waitFor(() => screen.getAllByRole('spinbutton'));

    const inputs = screen.getAllByRole('spinbutton');
    // Change Tomato count to 6 (expected = 8, variance = -2)
    await act(async () => {
      fireEvent.change(inputs[0], { target: { value: '6' } });
      fireEvent.blur(inputs[0]);
    });

    await waitFor(() => {
      // Variance chip should show −2 or -2
      const chip = screen.getByText((t) => t.includes('2') && (t.includes('−') || t.includes('-')));
      expect(chip).toBeDefined();
    });
  });

  it('surfaces a reason picker when a count differs from expected', async () => {
    setup();
    await waitFor(() => screen.getAllByRole('spinbutton'));

    const inputs = screen.getAllByRole('spinbutton');
    await act(async () => {
      fireEvent.change(inputs[0], { target: { value: '6' } });
      fireEvent.blur(inputs[0]);
    });

    await waitFor(() => {
      // A reason <select> should appear
      const selects = screen.getAllByRole('combobox');
      expect(selects.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('Submit calls POST to daily-stock/:date/submit endpoint', async () => {
    // Provide a record where both items have closing stock + a variance reason
    const filledRecord = structuredClone(MOCK_RECORD);
    filledRecord.entries[0].closingStock = 6;
    filledRecord.entries[0].variance = -2;
    filledRecord.entries[0].varianceReason = 'wastage';
    filledRecord.entries[1].closingStock = 4;
    filledRecord.entries[1].variance = 0;
    filledRecord.entries[1].varianceReason = null;

    mockAxiosGet.mockResolvedValue({ data: filledRecord });
    mockAxiosPatch.mockResolvedValue({ data: {} });
    mockAxiosPost.mockResolvedValue({ data: {} });

    render(<StockTakeToday />);

    await waitFor(() => {
      // Submit button should be present and enabled when all fields filled
      const btn = screen.getByRole('button', { name: /submit stock take/i });
      expect(btn).toBeDefined();
    });

    const btn = screen.getByRole('button', { name: /submit stock take/i });
    await act(async () => {
      fireEvent.click(btn);
    });

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringMatching(/daily-stock\/.+\/submit/)
      );
    });
  });

  it('shows progress "1 of 2 counted" in footer when only one item counted', async () => {
    // Provide a record where only one item has a closing stock value
    const partialRecord = structuredClone(MOCK_RECORD);
    partialRecord.entries[0].closingStock = 7;

    mockAxiosGet.mockResolvedValue({ data: partialRecord });
    mockAxiosPatch.mockResolvedValue({ data: {} });
    mockAxiosPost.mockResolvedValue({ data: {} });

    render(<StockTakeToday />);

    await waitFor(() => {
      expect(screen.getByText(/1 of 2 counted/i)).toBeDefined();
    });
  });
});
