import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockList = vi.fn();
const mockStock = vi.fn();
const mockGetRecipe = vi.fn();
vi.mock('../../../../../api/recipesV2.js', () => ({
  listRecipes: (...a) => mockList(...a),
  getRecipe: (...a) => mockGetRecipe(...a),
  saveRecipe: vi.fn(),
  deleteRecipe: vi.fn(),
}));
vi.mock('../../../../../api/stockV2.js', () => ({ listStock: (...a) => mockStock(...a) }));
vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', name: 'Test' }),
}));
// Stubbed rather than rendered for real: the assertions below only need to
// know WHICH target the sheet was opened with (scope + id), not the sheet's
// own tab/loading behaviour, which `recipeEditorSheet.test.jsx` already
// covers in isolation. Map defined inline (not imported) since the real
// component's own `SCOPE_FOR` isn't exported.
vi.mock('../RecipeEditorSheet.jsx', () => {
  const SCOPE_FOR = { dish: 'item', category: 'category', option: 'option', bill: 'bill', order_type: 'order_type' };
  return {
    default: ({ target, ingredients }) => (
      <div
        data-testid="recipe-editor"
        data-scope={SCOPE_FOR[target.kind]}
        data-id={target.id}
        data-name={target.name}
        data-ingredients={Array.isArray(ingredients) ? ingredients.map((i) => i.name).join(',') : 'not-a-list'}
      />
    ),
  };
});

import RecipesV2 from '../RecipesV2.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  // Same shape as GET /inventory/v2/stock: { rows, summary }, not a bare array.
  mockStock.mockResolvedValue({ data: { rows: [{ _id: 'i1', name: 'Milk', unit: 'litre' }], summary: { total: 1 } } });
  mockGetRecipe.mockResolvedValue({ data: { exists: false, lines: [] } });
  mockList.mockResolvedValue({ data: {
    coverage: { covered: 12, uncovered: [
      { menuItemId: 'd9', name: 'Water Bottle', categoryName: 'Drinks' },
      { menuItemId: 'd8', name: 'Chips', categoryName: 'Sides' },
    ], sizeBlind: [], staleSizeKeys: [] },
    rules: [{ _id: 'x1', scope: 'item', match: 'd1', matchName: 'Latte', lineCount: 2, yield: 1 }],
    targets: { categories: [], options: [] },
  } });
});

describe('RecipesV2', () => {
  it('leads with what consumes nothing', async () => {
    render(<RecipesV2 />);
    // Exact match, not substring: the fixture's `covered: 12` would satisfy a
    // substring check against '2' (toHaveTextContent('2')) even though the
    // badge is supposed to show the UNCOVERED count, not the covered one.
    await waitFor(() => expect(screen.getByTestId('uncovered-count')).toHaveTextContent(/^2$/));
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
    // Assert on which target the sheet was opened with (scope + id) — it
    // must be THIS dish's own recipe (scope 'item', match its menuItemId),
    // not some other dish's.
    const sheet = await screen.findByTestId('recipe-editor');
    expect(sheet).toHaveAttribute('data-scope', 'item');
    expect(sheet).toHaveAttribute('data-id', 'd9');
  });

  // GET /inventory/v2/stock answers { rows, summary }. Handing the editor the
  // whole object crashed the ingredient picker ("ingredients.map is not a
  // function") the moment a recipe line rendered.
  it('hands the editor the stock rows as its ingredient list', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText('Water Bottle')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /water bottle/i }));
    const sheet = await screen.findByTestId('recipe-editor');
    expect(sheet).toHaveAttribute('data-ingredients', 'Milk');
  });

  it('lists the rules that do exist, with how many lines each carries', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText('Latte')).toBeInTheDocument());
    expect(screen.getByTestId('rule-lines-x1')).toHaveTextContent('2');
  });

  // App.jsx now redirects /inventory/packaging to this screen for v2 outlets,
  // but until this control existed, the only way in was editing a rule that
  // already had a coverage card or a rules-list row — a bill/order_type rule
  // has neither until it's been created once. Without this, a v2 outlet with
  // no migrated packaging rule could not create one at all.
  it('"Every bill" opens the editor on the bill scope with an empty match', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText('Latte')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^every bill$/i }));
    const sheet = await screen.findByTestId('recipe-editor');
    expect(sheet).toHaveAttribute('data-scope', 'bill');
    expect(sheet).toHaveAttribute('data-id', '-');
  });

  it('the Delivery order-type control opens the editor on that order type', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText('Latte')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^delivery$/i }));
    const sheet = await screen.findByTestId('recipe-editor');
    expect(sheet).toHaveAttribute('data-scope', 'order_type');
    expect(sheet).toHaveAttribute('data-id', 'delivery');
  });

  it('surfaces a load failure rather than rendering an empty screen', async () => {
    mockList.mockRejectedValue({ response: { data: { error: 'Inventory v2 is off for this outlet' } } });
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/inventory v2 is off/i));
  });

  it('opens a whole-category rule from the category list', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], sizeBlind: [], staleSizeKeys: [] },
      rules: [],
      targets: { categories: [{ name: 'Coffee', dishCount: 6 }], options: [] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /a whole category/i }));
    await userEvent.click(await screen.findByRole('button', { name: /coffee · 6 dishes/i }));
    expect(await screen.findByTestId('recipe-editor')).toHaveAttribute('data-scope', 'category');
  });

  it('warns about a sized dish whose sizes all take the same stock', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], staleSizeKeys: [],
        sizeBlind: [{ menuItemId: 'd1', name: 'Latte', sizes: ['small', 'large'] }] },
      rules: [], targets: { categories: [], options: [] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /size checks/i }));
    expect(screen.getByText(/latte/i)).toBeInTheDocument();
    expect(screen.getByText(/take the same stock/i)).toBeInTheDocument();
  });

  it('shows the menu\'s size labels verbatim, with the new wording', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], staleSizeKeys: [],
        sizeBlind: [{ menuItemId: 'd1', name: 'Latte', sizes: ['Small', 'Half plate'], sizeKeys: ['sm', 'half_plate'],
          rule: { scope: 'item', match: 'd1' } }] },
      rules: [], targets: { categories: [], options: [] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /size checks/i }));
    expect(screen.getByText(/small and half plate take the same stock/i)).toBeInTheDocument();
    expect(screen.getByText(/if a bigger size uses more, set sizes\./i)).toBeInTheDocument();
    expect(screen.queryByText(/fine for food/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/half_plate/i)).not.toBeInTheDocument();
  });

  it('"Fix sizes" opens the category rule that covers the dish, not a fresh dish rule', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], staleSizeKeys: [],
        sizeBlind: [{ menuItemId: 'd1', name: 'Latte', sizes: ['Small', 'Large'], sizeKeys: ['small', 'large'],
          rule: { scope: 'category', match: 'Coffee' } }] },
      rules: [{ _id: 'c1', scope: 'category', match: 'Coffee', matchName: 'Coffee', lineCount: 1 }],
      targets: { categories: [], options: [] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /size checks/i }));
    await userEvent.click(screen.getByRole('button', { name: /fix sizes/i }));
    const sheet = await screen.findByTestId('recipe-editor');
    expect(sheet).toHaveAttribute('data-scope', 'category');
    expect(sheet).toHaveAttribute('data-id', 'Coffee');
    expect(sheet).toHaveAttribute('data-name', 'Coffee');
  });

  it('"Fix sizes" opens the dish\'s own rule when it has one', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], staleSizeKeys: [],
        sizeBlind: [{ menuItemId: 'd1', name: 'Latte', sizes: ['Small', 'Large'], sizeKeys: ['small', 'large'],
          rule: { scope: 'item', match: 'd1' } }] },
      rules: [], targets: { categories: [], options: [] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /size checks/i }));
    await userEvent.click(screen.getByRole('button', { name: /fix sizes/i }));
    const sheet = await screen.findByTestId('recipe-editor');
    expect(sheet).toHaveAttribute('data-scope', 'item');
    expect(sheet).toHaveAttribute('data-id', 'd1');
    expect(sheet).toHaveAttribute('data-name', 'Latte');
  });

  it('says "1 dish", not "1 dishes", in the category and add-on pickers', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], sizeBlind: [], staleSizeKeys: [] },
      rules: [],
      targets: { categories: [{ name: 'Tea', dishCount: 1 }], options: [{ label: 'Extra shot', dishCount: 1 }] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /a whole category/i }));
    expect(await screen.findByRole('button', { name: /tea · 1 dish set up/i })).toBeInTheDocument();
  });

  it('says "on 1 dish" for an add-on on one dish', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], sizeBlind: [], staleSizeKeys: [] },
      rules: [],
      targets: { categories: [], options: [{ label: 'Extra shot', dishCount: 1 }] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /an add-on/i }));
    expect(await screen.findByRole('button', { name: /extra shot · on 1 dish set up/i })).toBeInTheDocument();
  });

  it('warns about a rule that names a size nothing sells', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], sizeBlind: [],
        staleSizeKeys: [{ scope: 'category', match: 'Coffee', key: 'large' }] },
      rules: [{ _id: 'r1', scope: 'category', match: 'Coffee', matchName: 'Coffee', lineCount: 1 }],
      targets: { categories: [], options: [] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /size checks/i }));
    expect(screen.getByText(/never fires/i)).toBeInTheDocument();
  });

  // A category rule covers every dish in it, which takes those dishes out of
  // `uncovered` — and until one has a rule of its own it was listed nowhere,
  // so one bowl could not be given an extra the rest of its category lacks.
  it('opens a category-covered dish from the single-dish picker, to add its own extras', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 2, uncovered: [], sizeBlind: [], staleSizeKeys: [] },
      rules: [{ _id: 'c1', scope: 'category', match: 'Cake Bowl', matchName: 'Cake Bowl', lineCount: 3, yield: 1 }],
      targets: { categories: [{ name: 'Cake Bowl', dishCount: 2 }], options: [], dishes: [
        { menuItemId: 'b1', name: 'Cake Bowl', category: 'Cake Bowl', hasOwnRule: false },
        { menuItemId: 'b2', name: 'Triple Chocolate Cake Bowl', category: 'Cake Bowl', hasOwnRule: false },
      ] },
    } });
    render(<RecipesV2 />);
    await userEvent.click(await screen.findByRole('button', { name: /a single dish/i }));
    await userEvent.type(screen.getByPlaceholderText(/search dishes/i), 'triple');
    expect(screen.queryByRole('button', { name: /^cake bowl · cake bowl/i })).not.toBeInTheDocument();
    const row = screen.getByRole('button', { name: /triple chocolate cake bowl/i });
    expect(row).toHaveTextContent(/add extras/i);
    await userEvent.click(row);
    const editor = screen.getByTestId('recipe-editor');
    expect(editor).toHaveAttribute('data-scope', 'item');
    expect(editor).toHaveAttribute('data-id', 'b2');
  });
});
