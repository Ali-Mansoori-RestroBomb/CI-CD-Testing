/**
 * TDD: Task 7 — Recipes picker (Made/Packaging tags) + sauce-blend note
 *
 * Tests:
 *   1. Ingredient picker lists a Made item tagged "MADE"
 *   2. Ingredient picker lists a Packaging item tagged "PACK"
 *   3. Sauce-blend notes textarea is present in the recipe form
 *   4. sauceBlendNote is sent in the recipe POST payload
 *   5. sauceBlendNote is sent in the recipe PUT payload (edit)
 *   6. sauceBlendNote is shown on the recipe card
 *
 * Node: nvm use 22 (x64); run via:
 *   cd client && npx vitest run src/pages/owner/inventory/__tests__/recipesBlend.test.jsx
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

/* ─── mocks ──────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

const mockAxiosGet = vi.fn();
const mockAxiosPost = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosPut = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosPatch = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosDelete = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockAxiosGet(...args),
    post: (...args) => mockAxiosPost(...args),
    put: (...args) => mockAxiosPut(...args),
    patch: (...args) => mockAxiosPatch(...args),
    delete: (...args) => mockAxiosDelete(...args),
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
  { _id: 'ing-1', name: 'Whole Milk', unit: 'litre', costPerUnit: 60, kind: 'bought', isPackaging: false },
  // Made item — a prepared sauce
  { _id: 'ing-2', name: 'House Dip', unit: 'ml', costPerUnit: 5, kind: 'made', isPackaging: false },
  // Packaging item
  { _id: 'ing-3', name: 'Paper Cup', unit: 'pcs', costPerUnit: 1.5, kind: 'bought', isPackaging: true },
];

const MOCK_MENU_ITEMS = [
  { _id: 'mi-1', name: 'Masala Chai', category: 'Beverages', price: 80 },
];

const MOCK_RECIPES = [
  {
    _id: 'rec-1',
    menuItemId: { _id: 'mi-1', name: 'Masala Chai', category: 'Beverages', price: 80 },
    yield: 1,
    calculatedCost: 12,
    sauceBlendNote: '3 in-house : 2 chilli-garlic : 1 bbq',
    ingredients: [
      { ingredientId: { _id: 'ing-1', name: 'Whole Milk', unit: 'litre' }, quantity: 0.2 },
    ],
  },
];

const MOCK_PREPARATIONS = [];

/* ─── axios routing helper ───────────────────────────────────────────────── */

function makeGetHandler() {
  return (url) => {
    if (url.includes('/inventory/recipes')) return Promise.resolve({ data: MOCK_RECIPES });
    if (url.includes('/inventory/preparations')) return Promise.resolve({ data: MOCK_PREPARATIONS });
    if (url.includes('/inventory/ingredients')) return Promise.resolve({ data: MOCK_INGREDIENTS });
    if (url.includes('/menu/items')) return Promise.resolve({ data: MOCK_MENU_ITEMS });
    return Promise.resolve({ data: [] });
  };
}

/* ─── import under test ──────────────────────────────────────────────────── */

import RecipesMixes from '../RecipesMixes.jsx';

/* ─── setup ──────────────────────────────────────────────────────────────── */

beforeEach(() => {
  vi.clearAllMocks();
  mockAxiosGet.mockImplementation(makeGetHandler());
  mockAxiosPost.mockResolvedValue({ data: { _id: 'new-id' } });
  mockAxiosPut.mockResolvedValue({ data: {} });
  mockAxiosPatch.mockResolvedValue({ data: {} });
  mockAxiosDelete.mockResolvedValue({ data: {} });
});

/* ─── helpers ─────────────────────────────────────────────────────────────── */

/** Open the "Add Recipe" drawer */
async function openAddRecipeForm() {
  render(<RecipesMixes />);
  await waitFor(() => screen.getByText('Masala Chai'));
  const addBtn = screen.getByRole('button', { name: /add recipe/i });
  fireEvent.click(addBtn);
  // Wait for the form drawer to appear
  await waitFor(() => screen.getByLabelText(/menu item/i));
  // Add an ingredient row so the picker appears
  const addRowBtn = screen.getByRole('button', { name: /add row/i });
  fireEvent.click(addRowBtn);
  await waitFor(() => {
    const selects = screen.getAllByRole('combobox');
    expect(selects.length).toBeGreaterThan(1);
  });
}

/* ─── tests ──────────────────────────────────────────────────────────────── */

describe('RecipesMixes — Task 7: picker tags + sauce-blend note', () => {
  it('ingredient picker lists a Made item tagged [MADE]', async () => {
    await openAddRecipeForm();
    // All comboboxes: first is menu-item, rest are ingredient rows
    const selects = screen.getAllByRole('combobox');
    // The last select is the ingredient row we added
    const ingSelect = selects[selects.length - 1];
    const html = ingSelect.innerHTML;
    expect(html).toContain('House Dip');
    expect(html).toContain('MADE');
  });

  it('ingredient picker lists a Packaging item tagged [PACK]', async () => {
    await openAddRecipeForm();
    const selects = screen.getAllByRole('combobox');
    const ingSelect = selects[selects.length - 1];
    const html = ingSelect.innerHTML;
    expect(html).toContain('Paper Cup');
    expect(html).toContain('PACK');
  });

  it('Sauce blend notes textarea is present in the recipe form', async () => {
    await openAddRecipeForm();
    // Should find a textarea or input labelled for sauce blend
    const blendField = screen.getByLabelText(/sauce blend/i);
    expect(blendField).toBeDefined();
  });

  it('sauceBlendNote is included in the recipe POST payload', async () => {
    await openAddRecipeForm();

    // Select a menu item
    const menuSelect = screen.getByLabelText(/menu item/i);
    fireEvent.change(menuSelect, { target: { value: 'mi-1' } });

    // Fill sauce blend note
    const blendField = screen.getByLabelText(/sauce blend/i);
    fireEvent.change(blendField, { target: { value: '3 in-house : 2 chilli-garlic' } });

    // Select ingredient in the row
    const selects = screen.getAllByRole('combobox');
    const ingSelect = selects[selects.length - 1];
    fireEvent.change(ingSelect, { target: { value: 'ing-1' } });

    // Set quantity
    const qtyInputs = screen.getAllByPlaceholderText(/qty/i);
    fireEvent.change(qtyInputs[0], { target: { value: '0.2' } });

    // Submit
    const saveBtn = screen.getByRole('button', { name: /save recipe/i });
    await act(async () => { fireEvent.click(saveBtn); });

    await waitFor(() => expect(mockAxiosPost).toHaveBeenCalled());

    const [, payload] = mockAxiosPost.mock.calls[0];
    expect(payload.sauceBlendNote).toBe('3 in-house : 2 chilli-garlic');
  });

  it('sauceBlendNote is included in the recipe PUT payload (edit)', async () => {
    render(<RecipesMixes />);
    await waitFor(() => screen.getByText('Masala Chai'));

    // Click edit
    const editBtn = screen.getByRole('button', { name: /edit masala chai/i });
    fireEvent.click(editBtn);

    await waitFor(() => screen.getByLabelText(/sauce blend/i));

    // The existing note should be pre-populated
    const blendField = screen.getByLabelText(/sauce blend/i);
    expect(blendField.value).toBe('3 in-house : 2 chilli-garlic : 1 bbq');

    // Update it
    fireEvent.change(blendField, { target: { value: '2 in-house : 1 chilli' } });

    const updateBtn = screen.getByRole('button', { name: /update recipe/i });
    await act(async () => { fireEvent.click(updateBtn); });

    await waitFor(() => expect(mockAxiosPut).toHaveBeenCalled());

    const [, payload] = mockAxiosPut.mock.calls[0];
    expect(payload.sauceBlendNote).toBe('2 in-house : 1 chilli');
  });

  it('sauceBlendNote is shown on the recipe card', async () => {
    render(<RecipesMixes />);
    await waitFor(() => screen.getByText('Masala Chai'));
    // The recipe card should show the blend note
    expect(document.body.textContent).toContain('3 in-house : 2 chilli-garlic : 1 bbq');
  });
});
