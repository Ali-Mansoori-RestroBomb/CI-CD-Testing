/**
 * TDD test: RecipesMixes — Recipes + Mixes (preparations) screen — Task 6
 *
 * Mocks:
 *   - react-router-dom: useNavigate
 *   - api/axiosInstance.js: GET /inventory/recipes, GET /inventory/preparations,
 *       GET /inventory/ingredients, GET /menu/items
 *   - context/RestaurantContext.jsx: useRestaurant
 *   - store/authStore.js: useAuthStore
 *
 * Assertions:
 *   1. Recipes section shows dish name, cost (₹), margin %, yield
 *   2. Add recipe posts {menuItemId, yield, ingredients:[{ingredientId, quantity}]}
 *      to /inventory/recipes
 *   3. Edit recipe opens form and PUTs the shape to /inventory/recipes/:id
 *   4. Mixes section shows prep name and calculated cost
 *   5. Add prep posts the prep shape to /inventory/preparations
 *   6. Deactivate calls DELETE /inventory/preparations/:id
 *   7. No emoji characters in rendered output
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
  { _id: 'ing-1', name: 'Whole Milk', unit: 'litre', costPerUnit: 60 },
  { _id: 'ing-2', name: 'Bread Flour', unit: 'kg', costPerUnit: 45 },
];

const MOCK_MENU_ITEMS = [
  { _id: 'mi-1', name: 'Masala Chai', category: 'Beverages', price: 80 },
  { _id: 'mi-2', name: 'Butter Toast', category: 'Snacks', price: 60 },
];

const MOCK_RECIPES = [
  {
    _id: 'rec-1',
    menuItemId: { _id: 'mi-1', name: 'Masala Chai', category: 'Beverages', price: 80 },
    yield: 2,
    calculatedCost: 24,
    ingredients: [
      { ingredientId: { _id: 'ing-1', name: 'Whole Milk', unit: 'litre' }, quantity: 0.4 },
    ],
  },
];

const MOCK_PREPARATIONS = [
  {
    _id: 'prep-1',
    name: 'Green Chutney',
    category: 'Chutney',
    price: 0,
    yield: 10,
    calculatedCost: 18.5,
    isActive: true,
    ingredients: [
      { ingredientId: { _id: 'ing-2', name: 'Bread Flour', unit: 'kg' }, quantity: 0.2 },
    ],
  },
];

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

/* ─── import under test (after mocks) ───────────────────────────────────── */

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

describe('RecipesMixes', () => {
  // ── Recipes section ──

  it('shows recipe dish name, cost and margin %', async () => {
    render(<RecipesMixes />);
    await waitFor(() => {
      expect(screen.getByText('Masala Chai')).toBeDefined();
    });
    const body = document.body.textContent;
    // cost
    expect(body).toContain('24');
    // margin = (80 - 24) / 80 * 100 = 70%
    expect(body).toContain('70');
    expect(body).toMatch(/%/);
  });

  it('shows recipe yield', async () => {
    render(<RecipesMixes />);
    await waitFor(() => {
      expect(screen.getByText('Masala Chai')).toBeDefined();
    });
    // yield is 2 portions
    expect(document.body.textContent).toContain('2');
  });

  it('shows recipe ingredient BOM', async () => {
    render(<RecipesMixes />);
    await waitFor(() => {
      expect(screen.getByText('Masala Chai')).toBeDefined();
    });
    expect(document.body.textContent).toContain('Whole Milk');
  });

  it('Add Recipe button opens form and submitting POSTs correct shape', async () => {
    render(<RecipesMixes />);
    await waitFor(() => screen.getByText('Masala Chai'));

    // open add recipe form
    const addBtn = screen.getByRole('button', { name: /add recipe/i });
    fireEvent.click(addBtn);

    await waitFor(() => {
      // form should have a menu item select
      expect(screen.getByRole('combobox', { name: /menu item/i })).toBeDefined();
    });

    // select menu item
    const menuSelect = screen.getByRole('combobox', { name: /menu item/i });
    fireEvent.change(menuSelect, { target: { value: 'mi-2' } });

    // set yield
    const yieldInput = screen.getByRole('spinbutton', { name: /yield/i });
    fireEvent.change(yieldInput, { target: { value: '3' } });

    // add ingredient row
    const addRowBtn = screen.getByRole('button', { name: /add row/i });
    fireEvent.click(addRowBtn);

    await waitFor(() => {
      // ingredient combobox should appear
      const combos = screen.getAllByRole('combobox');
      expect(combos.length).toBeGreaterThan(1);
    });

    // select ingredient in the first row
    const combos = screen.getAllByRole('combobox');
    const ingSelect = combos[combos.length - 1];
    fireEvent.change(ingSelect, { target: { value: 'ing-1' } });

    // set quantity
    const qtyInputs = screen.getAllByPlaceholderText(/qty/i);
    fireEvent.change(qtyInputs[0], { target: { value: '0.5' } });

    // submit
    const saveBtn = screen.getByRole('button', { name: /save recipe/i });
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalled();
    });

    const [url, payload] = mockAxiosPost.mock.calls[0];
    expect(url).toContain('/inventory/recipes');
    expect(payload.menuItemId).toBe('mi-2');
    expect(typeof payload.yield).toBe('number');
    expect(Array.isArray(payload.ingredients)).toBe(true);
    expect(payload.ingredients[0].ingredientId).toBe('ing-1');
    expect(typeof payload.ingredients[0].quantity).toBe('number');
  });

  it('Edit recipe PUTs updated shape to /inventory/recipes/:id', async () => {
    render(<RecipesMixes />);
    await waitFor(() => screen.getByText('Masala Chai'));

    const editBtn = screen.getByRole('button', { name: /edit masala chai/i });
    fireEvent.click(editBtn);

    await waitFor(() => {
      // yield field should be populated with the existing value
      const yieldInput = screen.getByRole('spinbutton', { name: /yield/i });
      expect(yieldInput.value).toBe('2');
    });

    // change yield
    const yieldInput = screen.getByRole('spinbutton', { name: /yield/i });
    fireEvent.change(yieldInput, { target: { value: '4' } });

    const updateBtn = screen.getByRole('button', { name: /update recipe/i });
    await act(async () => {
      fireEvent.click(updateBtn);
    });

    await waitFor(() => {
      expect(mockAxiosPut).toHaveBeenCalled();
    });

    const [url, payload] = mockAxiosPut.mock.calls[0];
    expect(url).toContain('/inventory/recipes/rec-1');
    expect(payload.yield).toBe(4);
    expect(Array.isArray(payload.ingredients)).toBe(true);
  });

  // ── Mixes (preparations) section ──

  it('shows mix name and calculated cost', async () => {
    render(<RecipesMixes />);
    await waitFor(() => {
      expect(screen.getByText('Green Chutney')).toBeDefined();
    });
    const body = document.body.textContent;
    expect(body).toContain('18.5');
  });

  it('Add Mix button opens form and submitting POSTs prep shape', async () => {
    render(<RecipesMixes />);
    await waitFor(() => screen.getByText('Green Chutney'));

    const addMixBtn = screen.getByRole('button', { name: /add mix/i });
    fireEvent.click(addMixBtn);

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: /name/i })).toBeDefined();
    });

    const nameInput = screen.getByRole('textbox', { name: /name/i });
    fireEvent.change(nameInput, { target: { value: 'Tamarind Chutney' } });

    const saveBtn = screen.getByRole('button', { name: /create/i });
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalled();
    });

    const [url, payload] = mockAxiosPost.mock.calls[0];
    expect(url).toContain('/inventory/preparations');
    expect(payload.name).toBe('Tamarind Chutney');
    expect(typeof payload.yield).toBe('number');
    expect(Array.isArray(payload.ingredients)).toBe(true);
  });

  it('Deactivate button calls DELETE /inventory/preparations/:id', async () => {
    // mock window.confirm to return true
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<RecipesMixes />);
    await waitFor(() => screen.getByText('Green Chutney'));

    const deactivateBtn = screen.getByRole('button', { name: /deactivate/i });
    await act(async () => {
      fireEvent.click(deactivateBtn);
    });

    await waitFor(() => {
      expect(mockAxiosDelete).toHaveBeenCalled();
    });

    const [url] = mockAxiosDelete.mock.calls[0];
    expect(url).toContain('/inventory/preparations/prep-1');

    vi.restoreAllMocks();
  });

  it('contains no emoji characters in rendered output', async () => {
    const { container } = render(<RecipesMixes />);
    await waitFor(() => screen.getByText('Masala Chai'));
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(container.textContent)).toBe(false);
  });
});
