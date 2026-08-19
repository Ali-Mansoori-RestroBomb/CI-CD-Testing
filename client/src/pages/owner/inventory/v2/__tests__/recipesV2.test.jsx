import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockList = vi.fn();
const mockStock = vi.fn();
vi.mock('../../../../../api/recipesV2.js', () => ({
  listRecipes: (...a) => mockList(...a),
  getRecipe: vi.fn().mockResolvedValue({ data: { exists: false, lines: [] } }),
  saveRecipe: vi.fn(),
  deleteRecipe: vi.fn(),
}));
vi.mock('../../../../../api/stockV2.js', () => ({ listStock: (...a) => mockStock(...a) }));
vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', name: 'Test' }),
}));

import RecipesV2 from '../RecipesV2.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  mockStock.mockResolvedValue({ data: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] });
  mockList.mockResolvedValue({ data: {
    coverage: { covered: 12, uncovered: [
      { menuItemId: 'd9', name: 'Water Bottle', categoryName: 'Drinks' },
      { menuItemId: 'd8', name: 'Chips', categoryName: 'Sides' },
    ] },
    rules: [{ _id: 'x1', scope: 'item', match: 'd1', matchName: 'Latte', lineCount: 2, yield: 1 }],
  } });
});

describe('RecipesV2', () => {
  it('leads with what consumes nothing', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByTestId('uncovered-count')).toHaveTextContent('2'));
    expect(screen.getByText('Water Bottle')).toBeInTheDocument();
    expect(screen.getByText('Chips')).toBeInTheDocument();
  });

  it('says so plainly when everything is covered', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 14, uncovered: [] },
      rules: [{ _id: 'x1', scope: 'item', match: 'd1', matchName: 'Latte', lineCount: 2, yield: 1 }],
    } });
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText(/every dish on sale consumes something/i)).toBeInTheDocument());
    expect(screen.queryByTestId('uncovered-count')).not.toBeInTheDocument();
  });

  it('opens the editor on an uncovered dish', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText('Water Bottle')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /water bottle/i }));
    await waitFor(() => expect(screen.getByRole('tab', { name: /ingredients/i })).toBeInTheDocument());
  });

  it('lists the rules that do exist, with how many lines each carries', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText('Latte')).toBeInTheDocument());
    expect(screen.getByTestId('rule-lines-x1')).toHaveTextContent('2');
  });

  it('surfaces a load failure rather than rendering an empty screen', async () => {
    mockList.mockRejectedValue({ response: { data: { error: 'Inventory v2 is off for this outlet' } } });
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/inventory v2 is off/i));
  });
});
