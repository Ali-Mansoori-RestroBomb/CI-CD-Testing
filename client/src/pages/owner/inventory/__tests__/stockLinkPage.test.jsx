/**
 * StockLinkPage — auto-suggested "Link to stock" screen (base items + add-ons).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1' }),
}));

const api = vi.hoisted(() => ({
  getStockLinkSuggestions: vi.fn(),
  saveStockLinks: vi.fn(() => Promise.resolve({})),
  removeStockLink: vi.fn(() => Promise.resolve({})),
  getAddonLinkSuggestions: vi.fn(),
  saveAddonLinks: vi.fn(() => Promise.resolve({})),
  removeAddonLink: vi.fn(() => Promise.resolve({})),
}));
vi.mock('../../../../api/inventory.js', () => api);

import StockLinkPage from '../StockLinkPage.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  api.getStockLinkSuggestions.mockResolvedValue({ data: {
    items: [{ menuItemId: 'm1', name: 'Wild Mushroom', hasVariants: true, linkedIngredientId: null, suggestedIngredientId: 'i1', suggestionConfidence: 'partial' }],
    ingredients: [{ _id: 'i1', name: 'Wild Mushroom Dim-sum' }, { _id: 'i2', name: 'Watermelon Drink' }],
  } });
  api.getAddonLinkSuggestions.mockResolvedValue({ data: {
    items: [{ label: 'Extra Cheese', count: 2, linkedIngredientId: null, linkedQuantity: null, linkedUnit: null, suggestedIngredientId: 'c1', suggestionConfidence: 'partial' }],
    ingredients: [{ _id: 'c1', name: 'Cheese' }],
  } });
});

describe('StockLinkPage', () => {
  it('renders base items with the suggested ingredient pre-selected + auto-qty label', async () => {
    render(<StockLinkPage />);
    expect(await screen.findByText('Wild Mushroom')).toBeInTheDocument();
    // suggested ingredient pre-selected
    const select = screen.getAllByRole('combobox')[0];
    expect(select).toHaveAttribute('data-value', 'i1');
    // variant item shows auto qty, not an input
    expect(screen.getByText('auto from choice')).toBeInTheDocument();
  });

  it('"Link all suggested" posts the suggested base links', async () => {
    render(<StockLinkPage />);
    const btn = await screen.findByRole('button', { name: /link all suggested/i });
    fireEvent.click(btn);
    await waitFor(() => expect(api.saveStockLinks).toHaveBeenCalledWith('r1', [
      { menuItemId: 'm1', ingredientId: 'i1' },
    ]));
  });

  it('renders an Add-ons section with an amount input + saves on Link', async () => {
    render(<StockLinkPage />);
    expect(await screen.findByText('Extra Cheese')).toBeInTheDocument();
    const amount = screen.getByPlaceholderText('amt');
    fireEvent.change(amount, { target: { value: '30' } });
    const linkBtns = screen.getAllByRole('button', { name: /^link$/i });
    fireEvent.click(linkBtns[linkBtns.length - 1]); // the add-on Link button
    await waitFor(() => expect(api.saveAddonLinks).toHaveBeenCalledWith('r1', [
      { optionLabel: 'Extra Cheese', ingredientId: 'c1', quantity: 30, unit: 'g' },
    ]));
  });
});
