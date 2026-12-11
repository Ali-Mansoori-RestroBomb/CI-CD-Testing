/**
 * TDD test: QuickAddStockDrawer inside AllStock — Task 6
 *
 * Mocks:
 *   - react-router-dom: useNavigate
 *   - api/inventory.js: getUnifiedInventory, adjustIngredientStock, quickPurchaseStock
 *   - api/axiosInstance.js: GET suppliers + preparations
 *   - context/RestaurantContext.jsx: useRestaurant
 *   - store/authStore.js: useAuthStore
 *
 * Assertions:
 *   1. "Add stock" button is present in the header
 *   2. Clicking "Add stock" opens the QuickAddStockDrawer dialog
 *   3. Drawer shows ingredient select, quantity input, optional cost + note
 *   4. Submit is disabled when quantity is empty
 *   5. Submit is disabled when quantity is 0
 *   6. Filling ingredient + valid quantity enables submit and calls quickPurchaseStock
 *   7. quickPurchaseStock called with { ingredientId, quantity } only (no extra fields when
 *      optional fields are left blank)
 *   8. No emoji in rendered output
 *
 * Run:
 *   cd client && npx vitest run src/pages/owner/inventory/__tests__/quickAddStock.test.jsx
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

/* ─── mocks ──────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

const mockGetUnifiedInventory = vi.fn();
const mockAdjustIngredientStock = vi.fn(() => Promise.resolve({ data: {} }));
const mockQuickPurchaseStock = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../api/inventory.js', () => ({
  getUnifiedInventory: (...args) => mockGetUnifiedInventory(...args),
  adjustIngredientStock: (...args) => mockAdjustIngredientStock(...args),
  quickPurchaseStock: (...args) => mockQuickPurchaseStock(...args),
}));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url.includes('/inventory/suppliers')) return Promise.resolve({ data: [] });
      if (url.includes('/inventory/preparations')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'rest-1',
    name: 'Test Cafe',
    flags: {},
    plan: { tier: 'growth', isActive: true },
  }),
}));

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) =>
    sel({ user: { restaurantId: 'rest-1', role: 'owner' } }),
}));

/* ─── test data ──────────────────────────────────────────────────────────── */

const MOCK_INGREDIENTS = [
  { _id: 'ing-1', name: 'Whole Milk', category: 'Dairy', currentStock: 10, minimumStock: 5, unit: 'litre', costPerUnit: 60 },
  { _id: 'ing-2', name: 'Bread Flour', category: 'Bakery', currentStock: 25, minimumStock: 5, unit: 'kg', costPerUnit: 45 },
];

const MOCK_UNIFIED = { data: { ingredients: MOCK_INGREDIENTS } };

/* ─── import under test ──────────────────────────────────────────────────── */

import AllStock from '../AllStock.jsx';

/* ─── setup ──────────────────────────────────────────────────────────────── */

beforeEach(() => {
  vi.clearAllMocks();
  mockGetUnifiedInventory.mockResolvedValue(MOCK_UNIFIED);
  mockQuickPurchaseStock.mockResolvedValue({ data: { _id: 'ing-1', currentStock: 15, unit: 'litre' } });
});

/* ─── helpers ────────────────────────────────────────────────────────────── */

async function renderAndWait() {
  render(<AllStock />);
  await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());
}

async function openQuickStockDrawer() {
  // Use aria-label to avoid matching the "Add item" button
  const addStockBtn = screen.getByRole('button', { name: /^add stock$/i });
  fireEvent.click(addStockBtn);
  const dialog = await screen.findByRole('dialog');
  return within(dialog);
}

/* ─── tests ──────────────────────────────────────────────────────────────── */

describe('QuickAddStockDrawer', () => {
  it('1. "Add stock" button is visible in the header', async () => {
    await renderAndWait();
    expect(screen.getByRole('button', { name: /^add stock$/i })).toBeDefined();
  });

  it('2. clicking "Add stock" opens the drawer with dialog role', async () => {
    await renderAndWait();
    await openQuickStockDrawer();
    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('3. drawer renders ingredient select, quantity, cost, and note fields', async () => {
    await renderAndWait();
    const dl = await openQuickStockDrawer();

    // Ingredient select (label contains "Ingredient")
    expect(dl.getByLabelText(/^ingredient \*/i)).toBeDefined();
    // Quantity input
    expect(dl.getByLabelText(/quantity to add/i)).toBeDefined();
    // Unit cost (optional)
    expect(dl.getByLabelText(/unit cost/i)).toBeDefined();
    // Note (optional)
    expect(dl.getByLabelText(/^note/i)).toBeDefined();
  });

  it('4. submit button is disabled when quantity is empty', async () => {
    await renderAndWait();
    const dl = await openQuickStockDrawer();

    // Select an ingredient but leave quantity blank
    const ingSelect = dl.getByLabelText(/^ingredient \*/i);
    fireEvent.change(ingSelect, { target: { value: 'ing-1' } });

    const submitBtn = dl.getByRole('button', { name: /^add stock$/i });
    expect(submitBtn.disabled).toBe(true);
  });

  it('5. submit button is disabled when quantity is 0', async () => {
    await renderAndWait();
    const dl = await openQuickStockDrawer();

    fireEvent.change(dl.getByLabelText(/^ingredient \*/i), { target: { value: 'ing-1' } });
    fireEvent.change(dl.getByLabelText(/quantity to add/i), { target: { value: '0' } });

    const submitBtn = dl.getByRole('button', { name: /^add stock$/i });
    expect(submitBtn.disabled).toBe(true);
  });

  it('6. valid ingredient + quantity enables submit and calls quickPurchaseStock', async () => {
    await renderAndWait();
    const dl = await openQuickStockDrawer();

    fireEvent.change(dl.getByLabelText(/^ingredient \*/i), { target: { value: 'ing-1' } });
    fireEvent.change(dl.getByLabelText(/quantity to add/i), { target: { value: '5' } });

    const submitBtn = dl.getByRole('button', { name: /^add stock$/i });
    expect(submitBtn.disabled).toBe(false);

    await act(async () => { fireEvent.click(submitBtn); });

    await waitFor(() => {
      expect(mockQuickPurchaseStock).toHaveBeenCalled();
    });
  });

  it('7. quickPurchaseStock called with { ingredientId, quantity } — no extra fields when optional blank', async () => {
    await renderAndWait();
    const dl = await openQuickStockDrawer();

    fireEvent.change(dl.getByLabelText(/^ingredient \*/i), { target: { value: 'ing-2' } });
    fireEvent.change(dl.getByLabelText(/quantity to add/i), { target: { value: '3' } });

    await act(async () => {
      fireEvent.click(dl.getByRole('button', { name: /^add stock$/i }));
    });

    await waitFor(() => expect(mockQuickPurchaseStock).toHaveBeenCalled());

    const [rid, body] = mockQuickPurchaseStock.mock.calls[0];
    expect(rid).toBe('rest-1');
    expect(body.ingredientId).toBe('ing-2');
    expect(body.quantity).toBe(3);
    // Optional fields must NOT be sent when blank
    expect(body.unitCost).toBeUndefined();
    expect(body.note).toBeUndefined();
  });

  it('8. no emoji characters in drawer output', async () => {
    await renderAndWait();
    await openQuickStockDrawer();
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(document.body.textContent)).toBe(false);
  });
});
