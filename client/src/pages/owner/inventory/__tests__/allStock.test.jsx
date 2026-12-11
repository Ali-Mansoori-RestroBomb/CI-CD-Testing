/**
 * TDD test: AllStock (all-stock list + add/edit) — Task 3
 *
 * Mocks:
 *   - react-router-dom: useNavigate
 *   - api/inventory.js: getUnifiedInventory → ingredients (one low, one normal) + one preparation
 *   - api/inventory.js: adjustIngredientStock resolves
 *   - api/axiosInstance.js: POST /inventory/ingredients, PATCH /inventory/ingredients/:id resolves
 *   - context/RestaurantContext.jsx: useRestaurant returns minimal restaurant
 *   - store/authStore.js: useAuthStore returns owner user
 *
 * Assertions:
 *   1. List shows each item's name + stock + unit
 *   2. A preparation shows a MADE tag
 *   3. A LOW item shows a LOW badge and sorts to the top of the list
 *   4. All/Low/Out filter chips narrow the list
 *   5. Inline − / + stepper calls adjustIngredientStock
 *   6. +Add item opens the ingredient form and submitting POSTs ingredient shape
 *   7. Price cell PATCHes costPerUnit and updates in-place without refetch
 *   8. Category select includes API categories + defaults; adding new category POSTs
 *   9. Unit field accepts custom typed value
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

vi.mock('../../../../api/inventory.js', () => ({
  getUnifiedInventory: (...args) => mockGetUnifiedInventory(...args),
  adjustIngredientStock: (...args) => mockAdjustIngredientStock(...args),
}));

// Axios mock for the direct POST /inventory/ingredients, GET /inventory/suppliers,
// and GET /inventory/preparations?active=false calls
const mockAxiosPost = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosPatch = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosGet = vi.fn((url) => {
  if (url.includes('/inventory/suppliers')) {
    return Promise.resolve({ data: [] });
  }
  if (url.includes('/inventory/preparations')) {
    return Promise.resolve({ data: [MOCK_PREPARATION] });
  }
  if (url.includes('/inventory/categories')) {
    return Promise.resolve({ data: [{ _id: 'c1', name: 'Frozen' }] });
  }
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

const MOCK_INGREDIENTS = [
  {
    _id: 'ing-1',
    name: 'Whole Milk',
    category: 'Dairy',
    currentStock: 2,
    minimumStock: 10,
    unit: 'litre',
    costPerUnit: 60,
  },
  {
    _id: 'ing-2',
    name: 'Bread Flour',
    category: 'Bakery',
    currentStock: 25,
    minimumStock: 5,
    unit: 'kg',
    costPerUnit: 45,
  },
];

// A preparation row comes in the unified payload as type='preparation'
const MOCK_PREPARATION = {
  _id: 'prep-1',
  name: 'Garlic Butter',
  category: 'Prepared',
  currentStock: 5,
  minimumStock: 2,
  unit: 'kg',
  type: 'preparation',
};

/* ─── unified payload shape ──────────────────────────────────────────────── */
/* Note: /inventory/unified does NOT return preparations; those come from a
   separate GET /inventory/preparations?active=false call. */

const MOCK_UNIFIED = {
  data: {
    ingredients: MOCK_INGREDIENTS,
  },
};

/* ─── import under test (after mocks) ───────────────────────────────────── */

import AllStock from '../AllStock.jsx';

/* ─── setup ──────────────────────────────────────────────────────────────── */

beforeEach(() => {
  vi.clearAllMocks();
  mockGetUnifiedInventory.mockResolvedValue(MOCK_UNIFIED);
  mockAdjustIngredientStock.mockResolvedValue({ data: {} });
  mockAxiosPost.mockResolvedValue({ data: { _id: 'ing-new' } });
  mockAxiosPatch.mockResolvedValue({ data: {} });
  mockAxiosGet.mockImplementation((url) => {
    if (url.includes('/inventory/suppliers')) return Promise.resolve({ data: [] });
    if (url.includes('/inventory/preparations')) return Promise.resolve({ data: [MOCK_PREPARATION] });
    if (url.includes('/inventory/categories')) return Promise.resolve({ data: [{ _id: 'c1', name: 'Frozen' }] });
    return Promise.resolve({ data: [] });
  });
});

/* ─── tests ───────────────────────────────────────────────────────────────── */

describe('AllStock', () => {
  it('shows each item name, current stock, and unit', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
      expect(screen.getByText('Bread Flour')).toBeDefined();
      expect(screen.getByText('Garlic Butter')).toBeDefined();
    });
    // stock values visible as number inputs (stepper) with the right value
    const stockInputs = screen.getAllByRole('spinbutton');
    const values = stockInputs.map((i) => i.value);
    expect(values).toContain('2');
    expect(values).toContain('25');
    // unit labels visible in the row
    const allText = document.body.textContent;
    expect(allText).toContain('litre');
    expect(allText).toContain('kg');
  });

  it('shows a MADE tag for a preparation row', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Garlic Butter')).toBeDefined();
    });
    expect(screen.getByText('MADE')).toBeDefined();
  });

  it('shows LOW badge on a low-stock ingredient', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
    });
    // "Whole Milk" has currentStock 2 < minimumStock 10 → LOW
    expect(screen.getByText('LOW')).toBeDefined();
  });

  it('LOW item sorts to the top of the unfiltered list', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
    });
    const items = screen.getAllByRole('row').filter((r) => r.dataset.itemId);
    if (items.length >= 2) {
      // First item must be the LOW one (Whole Milk)
      expect(items[0].dataset.itemId).toBe('ing-1');
    } else {
      // Fallback: confirm LOW badge is present (sorting visible via dom order)
      const allNames = screen
        .getAllByRole('cell')
        .filter((c) => ['Whole Milk', 'Bread Flour', 'Garlic Butter'].includes(c.textContent?.trim()));
      expect(allNames[0]?.textContent?.trim()).toBe('Whole Milk');
    }
  });

  it('All filter shows all items, Low filter shows only low-stock items', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
    });

    // "Low" filter chip
    const lowChip = screen.getByRole('button', { name: /^low$/i });
    fireEvent.click(lowChip);

    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
    });
    expect(screen.queryByText('Bread Flour')).toBeNull();

    // Back to "All"
    const allChip = screen.getByRole('button', { name: /^all$/i });
    fireEvent.click(allChip);
    await waitFor(() => {
      expect(screen.getByText('Bread Flour')).toBeDefined();
    });
  });

  it('Out filter shows only zero-stock items (empty when none are out)', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
    });
    const outChip = screen.getByRole('button', { name: /^out$/i });
    fireEvent.click(outChip);
    // None have currentStock === 0, so neither ingredient should be visible
    await waitFor(() => {
      expect(screen.queryByText('Whole Milk')).toBeNull();
    });
    expect(screen.queryByText('Bread Flour')).toBeNull();
  });

  it('inline Update/stepper calls adjustIngredientStock with the new value', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
    });

    // Find the stock input for Whole Milk (value=2) and change it
    const inputs = screen.getAllByRole('spinbutton');
    const milkInput = inputs.find((i) => i.value === '2');
    expect(milkInput).toBeDefined();

    fireEvent.change(milkInput, { target: { value: '8' } });
    // Blur triggers the save
    fireEvent.blur(milkInput);

    await waitFor(() => {
      expect(mockAdjustIngredientStock).toHaveBeenCalledWith('rest-1', 'ing-1', 8);
    });
  });

  it('+Add item button opens the ingredient form', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
    });

    const addBtn = screen.getByRole('button', { name: /add item/i });
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeDefined();
    });
    // Name field should be visible inside the drawer
    expect(screen.getByLabelText(/name/i)).toBeDefined();
  });

  it('submitting the add form POSTs the ingredient payload', async () => {
    render(<AllStock />);
    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeDefined();
    });

    // Open the drawer
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    await waitFor(() => screen.getByRole('dialog'));

    // Fill in name (minimum required field)
    const nameInput = screen.getByLabelText(/name/i);
    fireEvent.change(nameInput, { target: { value: 'New Tomato' } });

    // Submit
    const submitBtn = screen.getByRole('button', { name: /^add$/i });
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalled();
    });

    const [url, payload] = mockAxiosPost.mock.calls[0];
    expect(url).toContain('/inventory/ingredients');
    expect(payload.name).toBe('New Tomato');
    // Standard ingredient shape fields
    expect(typeof payload.currentStock).toBe('number');
    expect(typeof payload.minimumStock).toBe('number');
    expect(typeof payload.costPerUnit).toBe('number');
  });

  // ── Feature 1: Inline Price Cell ─────────────────────────────────────────

  it('clicking a Price cell opens an input for that ingredient', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    // Price cell is a button showing ₹60/litre; click it
    const priceBtn = screen.getByRole('button', { name: /edit price for whole milk/i });
    fireEvent.click(priceBtn);

    await waitFor(() => {
      expect(screen.getByRole('spinbutton', { name: /price per unit for whole milk/i })).toBeDefined();
    });
  });

  it('blurring the price input PATCHes /inventory/ingredients/:id with { costPerUnit }', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    // Open price editor
    const priceBtn = screen.getByRole('button', { name: /edit price for whole milk/i });
    fireEvent.click(priceBtn);

    const priceInput = await waitFor(() =>
      screen.getByRole('spinbutton', { name: /price per unit for whole milk/i })
    );

    fireEvent.change(priceInput, { target: { value: '75' } });
    fireEvent.blur(priceInput);

    await waitFor(() => {
      expect(mockAxiosPatch).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/ingredients/ing-1'),
        { costPerUnit: 75 }
      );
    });
  });

  it('price edit does NOT call getUnifiedInventory (no refetch)', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    const callsBefore = mockGetUnifiedInventory.mock.calls.length;

    const priceBtn = screen.getByRole('button', { name: /edit price for whole milk/i });
    fireEvent.click(priceBtn);

    const priceInput = await waitFor(() =>
      screen.getByRole('spinbutton', { name: /price per unit for whole milk/i })
    );
    fireEvent.change(priceInput, { target: { value: '80' } });
    fireEvent.blur(priceInput);

    await waitFor(() => {
      expect(mockAxiosPatch).toHaveBeenCalled();
    });

    expect(mockGetUnifiedInventory.mock.calls.length).toBe(callsBefore);
  });

  // ── Feature 3: Categories API + custom + unit combobox ────────────────────

  it('ingredient form category select includes API categories (Frozen) and defaults', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    await waitFor(() => screen.getByRole('dialog'));

    // Wait for the category select to load
    await waitFor(() => {
      const select = screen.getByLabelText(/category/i);
      const optionValues = Array.from(select.options).map((o) => o.value);
      const optionTexts = Array.from(select.options).map((o) => o.text);
      expect(optionValues).toContain('Frozen'); // from API
      expect(optionValues).toContain('Dairy'); // from defaults
      // The "new category" affordance has value __new__ and text "+ New category..."
      expect(optionValues).toContain('__new__');
      expect(optionTexts.some((t) => t.includes('New category'))).toBe(true);
    });
  });

  it('choosing "+ New category..." then entering a name POSTs /inventory/categories and selects it', async () => {
    // Mock POST categories to return new category
    mockAxiosPost.mockImplementation((url, body) => {
      if (url.includes('/inventory/categories')) {
        return Promise.resolve({ data: { _id: 'c-new', name: body.name } });
      }
      return Promise.resolve({ data: { _id: 'ing-new' } });
    });

    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    await waitFor(() => screen.getByRole('dialog'));

    // Wait for categories to load, then pick "+ New category..."
    const select = await waitFor(() => screen.getByLabelText(/category/i));
    fireEvent.change(select, { target: { value: '__new__' } });

    // The inline input should appear
    const newCatInput = await waitFor(() =>
      screen.getByRole('textbox', { name: /new category name/i })
    );
    fireEvent.change(newCatInput, { target: { value: 'Frozen Goods' } });

    // Click Add button
    const addCatBtn = screen.getAllByRole('button', { name: /^add$/i }).find(
      (b) => b.closest('[role="dialog"]')
    );
    await act(async () => {
      fireEvent.click(addCatBtn);
    });

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/categories'),
        { name: 'Frozen Goods' }
      );
    });
  });

  it('unit field accepts a custom typed value and submitting posts unit: "crate"', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    await waitFor(() => screen.getByRole('dialog'));

    // Fill name
    const nameInput = screen.getByLabelText(/name/i);
    fireEvent.change(nameInput, { target: { value: 'Eggs' } });

    // Set custom unit via the combobox input
    const unitInput = screen.getByRole('combobox', { name: /unit/i }) ||
      document.querySelector('#as-unit');
    // Use label selector
    const unitField = screen.getByPlaceholderText(/e.g. kg, litre, crate/i);
    fireEvent.change(unitField, { target: { value: 'crate' } });

    // Submit
    const submitBtn = screen.getByRole('button', { name: /^add$/i });
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/ingredients'),
        expect.objectContaining({ unit: 'crate' })
      );
    });
  });

  it('unit combobox shows the full option list on click even when a value is selected', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    await waitFor(() => screen.getByRole('dialog'));

    const unitField = screen.getByRole('combobox', { name: /unit/i });
    // pick a value first
    fireEvent.change(unitField, { target: { value: 'kg' } });
    // clicking the filled field should reveal the FULL list (litre/piece options present)
    fireEvent.click(unitField);
    await waitFor(() => {
      const opts = screen.getAllByRole('option').map((o) => o.textContent);
      expect(opts).toContain('kg');
      expect(opts).toContain('litre');
      expect(opts).toContain('piece');
    });
  });

  it('contains no emoji characters in rendered output', async () => {
    const { container } = render(<AllStock />);
    await waitFor(() => screen.getByText('Whole Milk'));
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(container.textContent)).toBe(false);
  });

  // ── Fix 1: inline ± must NOT trigger getUnifiedInventory (no page reload) ──

  it('inline + click calls adjustIngredientStock but does NOT call getUnifiedInventory again', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    // Reset call count after initial mount load
    const callsBeforeInteraction = mockGetUnifiedInventory.mock.calls.length;

    // Click + on Whole Milk (currentStock=2)
    const incBtn = screen.getByRole('button', { name: /increase stock for whole milk/i });
    fireEvent.click(incBtn);

    await waitFor(() => {
      expect(mockAdjustIngredientStock).toHaveBeenCalledWith('rest-1', 'ing-1', 3);
    });

    // getUnifiedInventory must NOT have been called again
    expect(mockGetUnifiedInventory.mock.calls.length).toBe(callsBeforeInteraction);
  });

  it('stock value updates in place after inline + click without a page reload', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    const incBtn = screen.getByRole('button', { name: /increase stock for whole milk/i });
    fireEvent.click(incBtn);

    await waitFor(() => {
      // The input for Whole Milk should now show 3 (was 2)
      const inputs = screen.getAllByRole('spinbutton');
      const milkInput = inputs.find((i) => Number(i.value) === 3);
      expect(milkInput).toBeDefined();
    });
  });

  // ── Fix 2: row order must stay stable when stock changes ─────────────────

  it('bumping a LOW item above its minimum keeps its row position (order stable)', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    // Capture row order before edit
    const rowsBefore = screen
      .getAllByRole('row')
      .filter((r) => r.dataset.itemId)
      .map((r) => r.dataset.itemId);

    // Whole Milk is LOW (2 < 10). Bump it way above minimum via input blur
    const inputs = screen.getAllByRole('spinbutton');
    const milkInput = inputs.find((i) => i.value === '2');
    fireEvent.change(milkInput, { target: { value: '50' } });
    fireEvent.blur(milkInput);

    await waitFor(() => {
      expect(mockAdjustIngredientStock).toHaveBeenCalledWith('rest-1', 'ing-1', 50);
    });

    // Row order must be unchanged
    const rowsAfter = screen
      .getAllByRole('row')
      .filter((r) => r.dataset.itemId)
      .map((r) => r.dataset.itemId);

    expect(rowsAfter).toEqual(rowsBefore);
  });

  // ── Fix 3: Price column ───────────────────────────────────────────────────

  it('renders the Price column header', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());
    expect(screen.getByText('Price')).toBeDefined();
  });

  it('renders costPerUnit as ₹<n>/<unit> in the Price column', async () => {
    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());
    // Whole Milk: costPerUnit=60, unit=litre → ₹60/litre
    const allText = document.body.textContent;
    expect(allText).toContain('60');
    // Match the price/unit pattern (₹ is rendered as HTML entity ₹ by React)
    // The cell text will contain something like "60/litre"
    expect(allText).toContain('/litre');
  });

  // ── Fix 4: fmtQty rounding ────────────────────────────────────────────────

  it('renders a long-decimal stock rounded to 2 decimal places', async () => {
    // Override mock with a high-precision stock value
    mockGetUnifiedInventory.mockResolvedValue({
      data: {
        ingredients: [
          { ...MOCK_INGREDIENTS[0], currentStock: 23.255 },
          MOCK_INGREDIENTS[1],
        ],
      },
    });

    render(<AllStock />);
    await waitFor(() => expect(screen.getByText('Whole Milk')).toBeDefined());

    // The StockCell input for Whole Milk should show "23.26" (2dp, no trailing zeros)
    // or "23.25" depending on JS rounding — either way it must be 2dp max, not "23.255"
    const inputs = screen.getAllByRole('spinbutton');
    const milkInput = inputs.find((i) => i.value.startsWith('23.'));
    expect(milkInput).toBeDefined();
    // Must not render the raw 5-sig value
    expect(milkInput.value).not.toBe('23.255');
    // Must be at most 2 decimal places
    const parts = milkInput.value.split('.');
    if (parts.length === 2) {
      expect(parts[1].length).toBeLessThanOrEqual(2);
    }
  });
});
