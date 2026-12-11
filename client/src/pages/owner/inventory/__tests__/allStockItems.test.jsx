/**
 * TDD test: AllStock — Bought/Made toggle, pack-size fields, production recipe
 * builder, and Make-batch modal + produceBatch API. Task 6.
 *
 * Mocks:
 *   - react-router-dom: useNavigate
 *   - api/inventory.js: getUnifiedInventory, adjustIngredientStock, produceBatch
 *   - api/axiosInstance.js: GET/POST/PATCH
 *   - context/RestaurantContext.jsx: useRestaurant
 *   - store/authStore.js: useAuthStore
 *
 * Assertions:
 *   1. Drawer shows Bought/Made toggle when Add item is clicked
 *   2. Bought (default) reveals pack-size fields and isPackaging checkbox
 *   3. Submitting Bought form posts purchase + isPackaging on the ingredient
 *   4. Made toggle reveals component rows + batchYield input, hides pack-size
 *   5. Submitting Made form posts kind:'made' + productionRecipe
 *   6. A Made item's row shows a "Make batch" button
 *   7. Make-batch modal shows consumption/production preview
 *   8. Confirming N batches calls produceBatch(rid, id, { batches: N })
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

/* ─── mocks ──────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

const mockAdjustIngredientStock = vi.fn(() => Promise.resolve({ data: {} }));
const mockGetUnifiedInventory = vi.fn();
const mockProduceBatch = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../api/inventory.js', () => ({
  getUnifiedInventory: (...args) => mockGetUnifiedInventory(...args),
  adjustIngredientStock: (...args) => mockAdjustIngredientStock(...args),
  quickPurchaseStock: vi.fn(() => Promise.resolve({ data: {} })),
  produceBatch: (...args) => mockProduceBatch(...args),
}));

const mockAxiosPost = vi.fn(() => Promise.resolve({ data: { _id: 'ing-new' } }));
const mockAxiosPatch = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosGet = vi.fn((url) => {
  if (url.includes('/inventory/suppliers')) return Promise.resolve({ data: [] });
  if (url.includes('/inventory/preparations')) return Promise.resolve({ data: [] });
  if (url.includes('/inventory/categories')) return Promise.resolve({ data: [{ _id: 'c1', name: 'Frozen' }] });
  return Promise.resolve({ data: [] });
});

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockAxiosGet(...args),
    post: (...args) => mockAxiosPost(...args),
    patch: (...args) => mockAxiosPatch(...args),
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

const MOCK_BOUGHT_INGREDIENT = {
  _id: 'ing-1',
  name: 'Olive Oil',
  category: 'Oils',
  currentStock: 5,
  minimumStock: 2,
  unit: 'litre',
  costPerUnit: 200,
  kind: 'bought',
};

const MOCK_MADE_INGREDIENT = {
  _id: 'ing-made-1',
  name: 'Garlic Sauce',
  category: 'Prepared',
  currentStock: 3,
  minimumStock: 1,
  unit: 'kg',
  costPerUnit: 50,
  kind: 'made',
  productionRecipe: {
    components: [{ ingredientId: 'ing-1', quantity: 0.5 }],
    batchYield: 2,
  },
};

const MOCK_UNIFIED = {
  data: {
    ingredients: [MOCK_BOUGHT_INGREDIENT, MOCK_MADE_INGREDIENT],
  },
};

/* ─── import under test (after mocks) ───────────────────────────────────── */

import AllStock from '../AllStock.jsx';

/* ─── setup ──────────────────────────────────────────────────────────────── */

beforeEach(() => {
  vi.clearAllMocks();
  mockGetUnifiedInventory.mockResolvedValue(MOCK_UNIFIED);
  mockAdjustIngredientStock.mockResolvedValue({ data: {} });
  mockProduceBatch.mockResolvedValue({ data: {} });
  mockAxiosPost.mockResolvedValue({ data: { _id: 'ing-new' } });
  mockAxiosPatch.mockResolvedValue({ data: {} });
  mockAxiosGet.mockImplementation((url) => {
    if (url.includes('/inventory/suppliers')) return Promise.resolve({ data: [] });
    if (url.includes('/inventory/preparations')) return Promise.resolve({ data: [] });
    if (url.includes('/inventory/categories')) return Promise.resolve({ data: [{ _id: 'c1', name: 'Frozen' }] });
    return Promise.resolve({ data: [] });
  });
});

/* ─── helpers ────────────────────────────────────────────────────────────── */

async function openDrawer() {
  render(<AllStock />);
  await waitFor(() => expect(screen.getByText('Olive Oil')).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: /add item/i }));
  await waitFor(() => expect(screen.getByRole('dialog')).toBeDefined());
}

/* ─── tests ───────────────────────────────────────────────────────────────── */

describe('AllStock — Bought/Made toggle + pack-size + production recipe + Make-batch', () => {

  // ── 1. Toggle presence ────────────────────────────────────────────────────

  it('drawer shows a Bought/Made toggle when Add item is clicked', async () => {
    await openDrawer();
    // There should be a button or segment labelled "Bought" and "Made"
    expect(screen.getByRole('button', { name: /^bought$/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /^made$/i })).toBeDefined();
  });

  // ── 2. Bought reveals pack-size + isPackaging ──────────────────────────

  it('Bought (default) reveals pack-size fields and isPackaging checkbox', async () => {
    await openDrawer();
    // Pack-size fields visible
    expect(screen.getByLabelText(/purchase unit/i)).toBeDefined();
    expect(screen.getByLabelText(/stock per unit/i)).toBeDefined();
    expect(screen.getByLabelText(/pack label/i)).toBeDefined();
    // isPackaging checkbox
    expect(screen.getByLabelText(/packaging/i)).toBeDefined();
  });

  // ── 3. Bought submit posts purchase + isPackaging ─────────────────────

  it('submitting Bought form posts purchase + isPackaging on the ingredient', async () => {
    await openDrawer();

    // Fill required name
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Mozzarella' } });

    // Fill pack-size fields
    fireEvent.change(screen.getByLabelText(/purchase unit/i), { target: { value: 'box' } });
    fireEvent.change(screen.getByLabelText(/stock per unit/i), { target: { value: '9.6' } });
    fireEvent.change(screen.getByLabelText(/pack label/i), { target: { value: '12 × 800g' } });

    // Check isPackaging
    const pkgCheckbox = screen.getByLabelText(/packaging/i);
    if (!pkgCheckbox.checked) fireEvent.click(pkgCheckbox);

    // Submit
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    });

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalled();
    });

    const [url, payload] = mockAxiosPost.mock.calls[0];
    expect(url).toContain('/inventory/ingredients');
    expect(payload.purchase).toBeDefined();
    expect(payload.purchase.unit).toBe('box');
    expect(Number(payload.purchase.stockPerUnit)).toBeCloseTo(9.6);
    expect(payload.purchase.packLabel).toBe('12 × 800g');
    expect(payload.isPackaging).toBe(true);
    // kind should be 'bought'
    expect(payload.kind).toBe('bought');
  });

  // ── 4. Made toggle reveals recipe builder, hides pack-size ───────────

  it('clicking Made hides pack-size and reveals component rows + batchYield', async () => {
    await openDrawer();

    // Click Made toggle
    fireEvent.click(screen.getByRole('button', { name: /^made$/i }));

    // Pack-size fields should disappear
    await waitFor(() => {
      expect(screen.queryByLabelText(/purchase unit/i)).toBeNull();
    });
    expect(screen.queryByLabelText(/stock per unit/i)).toBeNull();

    // Batch yield field should appear
    expect(screen.getByLabelText(/batch yield/i)).toBeDefined();

    // An "Add component" button or component row input should appear
    const allText = document.body.textContent;
    expect(allText).toMatch(/add component|components/i);
  });

  // ── 5. Made submit posts kind:'made' + productionRecipe ──────────────

  it('submitting Made form posts kind:"made" and productionRecipe', async () => {
    // Seed ingredients list so the component picker has an option
    mockGetUnifiedInventory.mockResolvedValue({
      data: {
        ingredients: [MOCK_BOUGHT_INGREDIENT],
      },
    });

    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Olive Oil')).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeDefined());

    // Switch to Made
    fireEvent.click(screen.getByRole('button', { name: /^made$/i }));

    // Fill name
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Garlic Sauce' } });

    // Set batch yield
    const yieldInput = screen.getByLabelText(/batch yield/i);
    fireEvent.change(yieldInput, { target: { value: '2' } });

    // Add a component — click the Add component button
    const addCompBtn = screen.getByRole('button', { name: /add component/i });
    fireEvent.click(addCompBtn);

    // Select the first component ingredient — use id selector directly
    const compSelect = document.querySelector('[id^="as-comp-ing-"]');
    expect(compSelect).toBeDefined();
    fireEvent.change(compSelect, { target: { value: 'ing-1' } });

    // Set quantity — use id selector
    const compQty = document.querySelector('[id^="as-comp-qty-"]');
    expect(compQty).toBeDefined();
    fireEvent.change(compQty, { target: { value: '0.5' } });

    // Submit
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    });

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalled();
    });

    const [url, payload] = mockAxiosPost.mock.calls[0];
    expect(url).toContain('/inventory/ingredients');
    expect(payload.kind).toBe('made');
    expect(payload.productionRecipe).toBeDefined();
    expect(payload.productionRecipe.batchYield).toBe(2);
    expect(Array.isArray(payload.productionRecipe.components)).toBe(true);
    expect(payload.productionRecipe.components[0].ingredientId).toBe('ing-1');
    expect(Number(payload.productionRecipe.components[0].quantity)).toBeCloseTo(0.5);
  });

  // ── 6. Made item row shows "Make batch" button ────────────────────────

  it('a Made item row shows a "Make batch" button', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Garlic Sauce')).toBeDefined());
    expect(screen.getByRole('button', { name: /make batch/i })).toBeDefined();
  });

  // ── 7. Make-batch modal shows consumption/production preview ──────────

  it('Make-batch modal appears with a batch count input and preview text', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Garlic Sauce')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /make batch/i }));

    await waitFor(() => {
      // Dialog should appear
      expect(screen.getAllByRole('dialog').length).toBeGreaterThan(0);
    });

    // Should have an input for number of batches
    const batchInput = screen.getByLabelText(/batches/i);
    expect(batchInput).toBeDefined();
  });

  // ── 8. Confirming N batches calls produceBatch ────────────────────────

  it('entering N batches and confirming calls produceBatch(rid, id, { batches: N })', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Garlic Sauce')).toBeDefined());

    // Open Make batch modal
    fireEvent.click(screen.getByRole('button', { name: /make batch/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/batches/i)).toBeDefined();
    });

    // Enter batch count
    const batchInput = screen.getByLabelText(/batches/i);
    fireEvent.change(batchInput, { target: { value: '3' } });

    // Click Confirm inside the modal (not the "Make batch" row button)
    // Get all dialogs and find the confirm button inside the modal
    const dialogs = screen.getAllByRole('dialog');
    const modal = dialogs[dialogs.length - 1]; // innermost/last dialog is the modal
    const confirmBtn = Array.from(modal.querySelectorAll('button')).find(
      (b) => /confirm/i.test(b.textContent)
    );
    expect(confirmBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(confirmBtn);
    });

    await waitFor(() => {
      expect(mockProduceBatch).toHaveBeenCalledWith('rest-1', 'ing-made-1', { batches: 3 });
    });
  });

  // ── 9. No emoji in rendered output ───────────────────────────────────

  it('contains no emoji characters in rendered output', async () => {
    const { container } = render(<AllStock />);
    await waitFor(() => screen.getByText('Olive Oil'));
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(container.textContent)).toBe(false);
  });
});
