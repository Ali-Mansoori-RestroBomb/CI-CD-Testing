/**
 * TDD test: recipe editor — unit toggle + per-variant amounts — Task 6
 *
 * Assertions:
 *   1. A recipe ingredient line for a kg ingredient shows a unit toggle defaulting to 'g'
 *   2. Saving sends the ingredient line with unit:'g'
 *   3. For a menu item with priceVariants, the per-variant amounts control appears
 *   4. Saving includes variantQuantities when per-variant amounts are set
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

/* ─── mocks (mirror recipesMixes.test.jsx) ───────────────────────────────── */

const mockNavigate = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }));

const mockAxiosGet = vi.fn();
const mockAxiosPost = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosPut = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosPatch = vi.fn(() => Promise.resolve({ data: {} }));
const mockAxiosDelete = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...a) => mockAxiosGet(...a),
    post: (...a) => mockAxiosPost(...a),
    put: (...a) => mockAxiosPut(...a),
    patch: (...a) => mockAxiosPatch(...a),
    delete: (...a) => mockAxiosDelete(...a),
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
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest-1', role: 'owner' } }),
}));

/* ─── test data ──────────────────────────────────────────────────────────── */

const MOCK_INGREDIENTS = [
  { _id: 'ing-kg', name: 'Sugar', unit: 'kg', costPerUnit: 50 },
];

const MOCK_MENU_ITEMS = [
  { _id: 'mi-plain', name: 'Masala Chai', category: 'Beverages', price: 80 },
  {
    _id: 'mi-variants',
    name: 'Biryani',
    category: 'Main',
    price: 300,
    priceVariants: [
      { key: 'half', label: 'Half', price: 180 },
      { key: 'full', label: 'Full', price: 300 },
    ],
  },
];

function makeGetHandler() {
  return (url) => {
    if (url.includes('/inventory/recipes'))     return Promise.resolve({ data: [] });
    if (url.includes('/inventory/preparations'))return Promise.resolve({ data: [] });
    if (url.includes('/inventory/ingredients')) return Promise.resolve({ data: MOCK_INGREDIENTS });
    if (url.includes('/menu/items'))            return Promise.resolve({ data: MOCK_MENU_ITEMS });
    return Promise.resolve({ data: [] });
  };
}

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

/* ─── tests ───────────────────────────────────────────────────────────────── */

describe('RecipesMixes — unit editor', () => {
  it('shows unit toggle defaulting to g for a kg ingredient line', async () => {
    render(<RecipesMixes />);
    // wait for load to finish (skeleton gone, Add Recipe button visible)
    await waitFor(() => screen.getByRole('button', { name: /add recipe/i }));

    // open add recipe form
    fireEvent.click(screen.getByRole('button', { name: /add recipe/i }));
    await waitFor(() => screen.getByRole('combobox', { name: /menu item/i }));

    // add an ingredient row
    fireEvent.click(screen.getByRole('button', { name: /add row/i }));

    // wait for ingredient select to appear
    await waitFor(() => {
      expect(screen.getAllByRole('combobox').length).toBeGreaterThan(1);
    });

    // select the kg ingredient (last combobox = ingredient select, unit select not yet rendered)
    const combosBeforeSelect = screen.getAllByRole('combobox');
    fireEvent.change(combosBeforeSelect[combosBeforeSelect.length - 1], {
      target: { value: 'ing-kg' },
    });

    // unit toggle should appear with 'g' as default (subUnitFor('kg') === 'g')
    await waitFor(() => {
      const unitSelect = screen.getByRole('combobox', { name: /entry unit/i });
      expect(unitSelect.value).toBe('g');
    });
  });

  it('saving sends unit:g in the ingredient payload for a kg ingredient', async () => {
    render(<RecipesMixes />);
    await waitFor(() => screen.getByRole('button', { name: /add recipe/i }));

    fireEvent.click(screen.getByRole('button', { name: /add recipe/i }));
    await waitFor(() => screen.getByRole('combobox', { name: /menu item/i }));

    // pick a menu item (no priceVariants)
    fireEvent.change(screen.getByRole('combobox', { name: /menu item/i }), {
      target: { value: 'mi-plain' },
    });

    // add ingredient row
    fireEvent.click(screen.getByRole('button', { name: /add row/i }));
    await waitFor(() => {
      expect(screen.getAllByRole('combobox').length).toBeGreaterThan(1);
    });

    // select kg ingredient
    const combos = screen.getAllByRole('combobox');
    fireEvent.change(combos[combos.length - 1], { target: { value: 'ing-kg' } });

    // set quantity
    await waitFor(() => screen.getAllByPlaceholderText(/qty/i));
    fireEvent.change(screen.getAllByPlaceholderText(/qty/i)[0], { target: { value: '100' } });

    // submit
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /save recipe/i }));
    });

    await waitFor(() => expect(mockAxiosPost).toHaveBeenCalled());
    const [, payload] = mockAxiosPost.mock.calls[0];
    expect(payload.ingredients[0].unit).toBe('g');
  });

  it('shows per-variant qty inputs inside ingredient rows when menu item has priceVariants', async () => {
    render(<RecipesMixes />);
    await waitFor(() => screen.getByRole('button', { name: /add recipe/i }));

    fireEvent.click(screen.getByRole('button', { name: /add recipe/i }));
    await waitFor(() => screen.getByRole('combobox', { name: /menu item/i }));

    // select menu item WITH priceVariants
    fireEvent.change(screen.getByRole('combobox', { name: /menu item/i }), {
      target: { value: 'mi-variants' },
    });

    // add an ingredient row — variant qty inputs appear per-line
    fireEvent.click(screen.getByRole('button', { name: /add row/i }));

    // per-variant qty inputs should appear inside the ingredient row
    await waitFor(() => {
      expect(screen.getByRole('spinbutton', { name: /qty for half \(row 0\)/i })).toBeDefined();
      expect(screen.getByRole('spinbutton', { name: /qty for full \(row 0\)/i })).toBeDefined();
    });
  });

  it('editing an existing recipe preserves saved unit:kg in the PUT payload', async () => {
    const RECIPE_WITH_KG = {
      _id: 'recipe-1',
      menuItemId: { _id: 'mi-plain', name: 'Masala Chai', category: 'Beverages', price: 80 },
      yield: 1,
      sauceBlendNote: '',
      ingredients: [{ ingredientId: 'ing-kg', quantity: 0.022, unit: 'kg' }],
    };

    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('/inventory/recipes'))      return Promise.resolve({ data: [RECIPE_WITH_KG] });
      if (url.includes('/inventory/preparations')) return Promise.resolve({ data: [] });
      if (url.includes('/inventory/ingredients'))  return Promise.resolve({ data: MOCK_INGREDIENTS });
      if (url.includes('/menu/items'))             return Promise.resolve({ data: MOCK_MENU_ITEMS });
      return Promise.resolve({ data: [] });
    });

    render(<RecipesMixes />);
    await waitFor(() => screen.getByRole('button', { name: /add recipe/i }));

    // open edit form
    fireEvent.click(screen.getByRole('button', { name: /edit masala chai/i }));
    await waitFor(() => screen.getByRole('button', { name: /update recipe/i }));

    // submit without touching the unit select at all
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /update recipe/i }));
    });

    await waitFor(() => expect(mockAxiosPut).toHaveBeenCalled());
    const [, payload] = mockAxiosPut.mock.calls[0];
    expect(payload.ingredients[0].unit).toBe('kg');
  });

  it('legacy line with no stored unit displays the base unit kg (not g) in the unit dropdown', async () => {
    const RECIPE_LEGACY = {
      _id: 'recipe-legacy',
      menuItemId: { _id: 'mi-plain', name: 'Masala Chai', category: 'Beverages', price: 80 },
      yield: 1,
      sauceBlendNote: '',
      ingredients: [{ ingredientId: 'ing-kg', quantity: 0.022, unit: '' }],
    };

    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('/inventory/recipes'))      return Promise.resolve({ data: [RECIPE_LEGACY] });
      if (url.includes('/inventory/preparations')) return Promise.resolve({ data: [] });
      if (url.includes('/inventory/ingredients'))  return Promise.resolve({ data: MOCK_INGREDIENTS });
      if (url.includes('/menu/items'))             return Promise.resolve({ data: MOCK_MENU_ITEMS });
      return Promise.resolve({ data: [] });
    });

    render(<RecipesMixes />);
    await waitFor(() => screen.getByRole('button', { name: /add recipe/i }));

    // open edit — edit button aria-label includes the menu item name
    fireEvent.click(screen.getByRole('button', { name: /edit masala chai/i }));
    await waitFor(() => screen.getByRole('button', { name: /update recipe/i }));

    // unit select must show 'kg' (base unit), not 'g' (sub-unit)
    const unitSelect = screen.getByRole('combobox', { name: /entry unit/i });
    expect(unitSelect.value).toBe('kg');
  });

  it('saving sends per-ingredient variantQuantities in the correct schema shape', async () => {
    render(<RecipesMixes />);
    await waitFor(() => screen.getByRole('button', { name: /add recipe/i }));

    fireEvent.click(screen.getByRole('button', { name: /add recipe/i }));
    await waitFor(() => screen.getByRole('combobox', { name: /menu item/i }));

    // select menu item with priceVariants
    fireEvent.change(screen.getByRole('combobox', { name: /menu item/i }), {
      target: { value: 'mi-variants' },
    });

    // add ingredient row
    fireEvent.click(screen.getByRole('button', { name: /add row/i }));
    await waitFor(() => screen.getAllByRole('combobox').length > 1);

    // select the kg ingredient
    const combos = screen.getAllByRole('combobox');
    fireEvent.change(combos[combos.length - 1], { target: { value: 'ing-kg' } });

    // set base qty
    await waitFor(() => screen.getAllByPlaceholderText(/qty/i));
    fireEvent.change(screen.getAllByPlaceholderText(/qty/i)[0], { target: { value: '100' } });

    // fill per-variant quantities inside the ingredient row
    await waitFor(() => screen.getByRole('spinbutton', { name: /qty for half \(row 0\)/i }));
    fireEvent.change(screen.getByRole('spinbutton', { name: /qty for half \(row 0\)/i }), {
      target: { value: '50' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: /qty for full \(row 0\)/i }), {
      target: { value: '100' },
    });

    // submit
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /save recipe/i }));
    });

    await waitFor(() => expect(mockAxiosPost).toHaveBeenCalled());
    const [, payload] = mockAxiosPost.mock.calls[0];
    // variantQuantities are now per ingredient line, not at the recipe level
    expect(payload.ingredients[0].variantQuantities).toBeDefined();
    expect(payload.ingredients[0].variantQuantities[0]).toMatchObject({
      variantKey: 'half',
      variantLabel: 'Half',
      quantity: 50,
    });
    expect(payload.ingredients[0].variantQuantities[1]).toMatchObject({
      variantKey: 'full',
      variantLabel: 'Full',
      quantity: 100,
    });
  });
});
