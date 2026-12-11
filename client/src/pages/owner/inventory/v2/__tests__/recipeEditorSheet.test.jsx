import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGet = vi.fn();
const mockSave = vi.fn();
vi.mock('../../../../../api/recipesV2.js', () => ({
  getRecipe: (...a) => mockGet(...a),
  saveRecipe: (...a) => mockSave(...a),
  deleteRecipe: vi.fn(),
  listRecipes: vi.fn(),
  previewDeduction: vi.fn(),
}));

import RecipeEditorSheet from '../RecipeEditorSheet.jsx';

const INGREDIENTS = [
  { _id: 'i1', name: 'Milk', unit: 'litre' },
  { _id: 'i2', name: 'Delivery box', unit: 'piece' },
];
const TARGET = {
  kind: 'dish', id: 'd1', name: 'Latte',
  variantOptions: [{ key: 'small', label: 'Small' }, { key: 'large', label: 'Large' }],
};

const payload = (lines = []) => ({ data: { exists: lines.length > 0, scope: 'item', match: 'd1', yield: 1, lines } });

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue(payload([
    { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } },
  ]));
  mockSave.mockResolvedValue(payload([]));
});

// Returns the onClose/onSaved mocks so a test can assert on them, not just
// pass them through — needed to prove a failed save leaves the sheet open.
const open = () => {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(
    <RecipeEditorSheet target={TARGET} restaurantId="r1" ingredients={INGREDIENTS} onClose={onClose} onSaved={onSaved} />,
  );
  return { onClose, onSaved };
};

// Renders with a caller-supplied target (bill / order_type scopes have no
// `variantOptions` and use their own id/match), for the scope-routing tests.
const openAs = (target, lines) => {
  mockGet.mockResolvedValue(payload(lines));
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(
    <RecipeEditorSheet target={target} restaurantId="r1" ingredients={INGREDIENTS} onClose={onClose} onSaved={onSaved} />,
  );
  return { onClose, onSaved };
};

describe('RecipeEditorSheet', () => {
  it('loads the dish rule and shows its lines under Ingredients', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    expect(mockGet).toHaveBeenCalledWith('r1', 'item', 'd1');
  });

  it('sends only the unconditioned lines back under Ingredients, and keeps packaging lines intact', async () => {
    // The tabs are a VIEW over one rule. Saving from the Ingredients tab must not
    // drop the packaging line that lives in the same `item` document — that would
    // silently delete the delivery box every time someone edited the milk.
    mockGet.mockResolvedValue(payload([
      { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } },
      { ingredientId: 'i2', name: 'Delivery box', qty: 1, unit: 'piece', variants: null, when: { orderType: 'delivery', variantKey: null } },
    ]));
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const body = mockSave.mock.calls.at(-1)[3];
    expect(body.lines).toHaveLength(2);
    expect(body.lines.find((l) => l.ingredientId === 'i2').when.orderType).toBe('delivery');
  });

  it('strips the _open view flag before saving', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getAllByRole('button', { name: /only sometimes/i })[0]);
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const body = mockSave.mock.calls.at(-1)[3];
    expect(body.lines[0].when).not.toHaveProperty('_open');
  });

  it('the Packaging tab shows the conditioned lines', async () => {
    mockGet.mockResolvedValue(payload([
      { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } },
      { ingredientId: 'i2', name: 'Delivery box', qty: 1, unit: 'piece', variants: null, when: { orderType: 'delivery', variantKey: null } },
    ]));
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('tab', { name: /packaging/i }));
    expect(screen.getByTestId('condition-order-type')).toHaveValue('delivery');
  });

  it('surfaces a server refusal instead of pretending the save worked', async () => {
    mockSave.mockRejectedValueOnce({
      response: { data: { error: 'A variant condition cannot be used on a bill rule — it is collected once per order.' } },
    });
    const { onClose } = open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/collected once per order/i));
    // A refused save must leave the sheet open — the owner needs to see the
    // message and fix the rule, not have it vanish out from under them.
    expect(onClose).not.toHaveBeenCalled();
  });

  it('adds a line', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
    expect(screen.getAllByLabelText(/^ingredient$/i).length).toBe(2);
  });

  it('shows Try an order for a dish', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /try an order/i })).toBeInTheDocument();
  });

  it('does not show Try an order for a bill rule', async () => {
    openAs({ kind: 'bill', id: '-', name: 'Every bill', variantOptions: [] }, []);
    await waitFor(() => expect(screen.getByText(/nothing is packed/i)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /try an order/i })).not.toBeInTheDocument();
  });

  it('a bill-scope target opens on Packaging directly and files its lines there, never Ingredients', async () => {
    // `bill` rules describe what rides on every order, not a dish's own
    // ingredients — even an unconditioned line belongs on Packaging. Ingredients
    // is unconditionally empty for this scope, so the sheet must not land there
    // by default — it opens on Packaging directly instead.
    openAs(
      { kind: 'bill', id: '', name: 'Every order' },
      [{ ingredientId: 'i2', name: 'Delivery box', qty: 1, unit: 'piece', variants: null, when: { orderType: null, variantKey: null } }],
    );
    await waitFor(() => expect(screen.getByDisplayValue('1')).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: /packaging/i })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: /ingredients/i }));
    expect(screen.getByText(/consumes nothing yet/i)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('1')).not.toBeInTheDocument();
  });

  it('prefers the server\'s variantOptions over the target\'s initial guess', async () => {
    // RecipesV2.jsx builds `target` before it has any priceVariants data and
    // passes `variantOptions: []` (or a stale guess) — getRecipe's response is
    // the only place the real sizes come from. If the sheet kept using the
    // target's guess instead of what just loaded, "Differs by size" would
    // either never appear or offer the wrong keys, and Task 8 would not have
    // fixed anything.
    mockGet.mockResolvedValue({
      data: {
        exists: true, scope: 'item', match: 'd1', yield: 1,
        variantOptions: [{ key: 'sm', label: 'Small' }, { key: 'lg', label: 'Large' }],
        lines: [
          { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } },
        ],
      },
    });
    render(
      <RecipeEditorSheet
        target={{ kind: 'dish', id: 'd1', name: 'Latte', variantOptions: [{ key: 'stale', label: 'Stale guess' }] }}
        restaurantId="r1" ingredients={INGREDIENTS} onClose={vi.fn()} onSaved={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /differs by size/i }));
    expect(screen.getByTestId('variant-qty-sm')).toBeInTheDocument();
    expect(screen.queryByTestId('variant-qty-stale')).not.toBeInTheDocument();
  });

  it('an order_type-scope target opens on Packaging directly and files its lines there, never Ingredients', async () => {
    // An order_type line can never carry a `when` at all (its `match` already
    // names the order type) — isConditioned alone would make Packaging
    // permanently empty for this scope, and so is Ingredients: the sheet must
    // open on Packaging directly rather than land on that dead tab first.
    openAs(
      { kind: 'order_type', id: 'delivery', name: 'Delivery' },
      [{ ingredientId: 'i2', name: 'Delivery box', qty: 1, unit: 'piece', variants: null, when: { orderType: null, variantKey: null } }],
    );
    await waitFor(() => expect(screen.getByDisplayValue('1')).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: /packaging/i })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: /ingredients/i }));
    expect(screen.getByText(/consumes nothing yet/i)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('1')).not.toBeInTheDocument();
  });

  it('a new line on an order_type-scope target carries no orderType condition, so it can be saved', async () => {
    // Before the fix, `addLine` hardcoded `when.orderType: 'delivery'` for
    // every line added from the Packaging tab, regardless of scope. Recipe.js's
    // pre('validate') hook (server/src/models/v2/Recipe.js:119-122) refuses
    // `when.orderType` on an order_type rule as redundant — the rule's own
    // `match` already names the channel — so the first save of any new line on
    // an order_type rule returned 400.
    // Opens on Packaging directly (order_type is a PACKAGING_ONLY_SCOPES
    // target), so no tab click is needed before adding the line.
    openAs({ kind: 'order_type', id: 'delivery', name: 'Delivery' }, []);
    await waitFor(() => expect(screen.getByText(/nothing is packed with this yet/i)).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '1');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const body = mockSave.mock.calls.at(-1)[3];
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0].when.orderType).toBeNull();
  });

  it('opens a bill target on the Packaging tab, since Ingredients is always empty for it', async () => {
    // Before this fix, EVERY brand-new "Every bill"/order-type rule (the
    // capability RecipesV2's new create control just added) landed on a
    // guaranteed-blank Ingredients tab, with "Add ingredient" appearing to do
    // nothing there (the line it adds is routed out of `shown` and dropped by
    // `toPayload` on save). Deriving the initial tab from scope fixes that.
    openAs({ kind: 'bill', id: '-', name: 'Every bill' }, []);
    await waitFor(() => expect(screen.getByRole('tab', { name: /packaging/i })).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: /packaging/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /ingredients/i })).toHaveAttribute('aria-selected', 'false');
  });

  it('still opens a dish target on the Ingredients tab', async () => {
    open();
    await waitFor(() => expect(screen.getByRole('tab', { name: /ingredients/i })).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: /ingredients/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /packaging/i })).toHaveAttribute('aria-selected', 'false');
  });

  // recipesV2.test.jsx mocks this component out to test which target it opens
  // WITH, not the real `SCOPE_FOR` mapping underneath. These two cover the
  // 'category' and 'option' branches end-to-end — the real sheet fetching the
  // real scope/match a whole-category or add-on picker row (RecipesV2.jsx)
  // hands it.
  it('a category-scope target fetches the category recipe by name, with the server\'s own sizes', async () => {
    mockGet.mockResolvedValue({
      data: {
        exists: false, scope: 'category', match: 'Coffee', yield: 1,
        variantOptions: [{ key: 'small', label: 'Small' }, { key: 'large', label: 'Large' }],
        lines: [],
      },
    });
    render(
      <RecipeEditorSheet
        target={{ kind: 'category', id: 'Coffee', name: 'Coffee', variantOptions: [] }}
        restaurantId="r1" ingredients={INGREDIENTS} onClose={vi.fn()} onSaved={vi.fn()}
      />,
    );
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('r1', 'category', 'Coffee'));
    // The category's own sizes (from the GET response, not the empty guess
    // RecipesV2.jsx's picker passes) must reach a line as size choices.
    await userEvent.click(await screen.findByRole('button', { name: /add ingredient/i }));
    await userEvent.click(screen.getByRole('button', { name: /differs by size/i }));
    expect(screen.getByTestId('variant-qty-small')).toBeInTheDocument();
    expect(screen.getByTestId('variant-qty-large')).toBeInTheDocument();
  });

  it('an option-scope target fetches the add-on\'s recipe by label', async () => {
    openAs({ kind: 'option', id: 'Oat milk', name: 'Oat milk', variantOptions: [] }, []);
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('r1', 'option', 'Oat milk'));
  });

  // Clicking "Differs by size" on a fresh line hides the plain quantity box,
  // which is still blank — and the save used to drop any line whose plain
  // quantity was blank, so every per-size line (brownie, cream, syrup)
  // vanished and only the plain-quantity packaging survived.
  it('saves a new line whose quantity was only ever given per size', async () => {
    mockGet.mockResolvedValue({ data: { ...payload([]).data, variantOptions: TARGET.variantOptions } });
    open();
    await waitFor(() => expect(screen.getByText(/consumes nothing yet/i)).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
    await userEvent.click(screen.getByRole('button', { name: /differs by size/i }));
    await userEvent.type(screen.getByTestId('variant-qty-small'), '1');
    await userEvent.type(screen.getByTestId('variant-qty-large'), '2');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const [line] = mockSave.mock.calls.at(-1)[3].lines;
    expect(line.variants).toEqual([
      { key: 'small', label: 'Small', qty: 1 },
      { key: 'large', label: 'Large', qty: 2 },
    ]);
    expect(line.qty).toBeGreaterThan(0);
  });

  it('refuses to save a line with no quantity at all, rather than silently dropping it', async () => {
    const { onClose } = open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/milk.*quantity/i);
    expect(mockSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps a saved per-size line in the payload on every save', async () => {
    mockGet.mockResolvedValue(payload([
      { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: [{ key: 'large', label: 'Large', qty: 0.3 }], when: { orderType: null, variantKey: null } },
    ]));
    open();
    await waitFor(() => expect(screen.getByTestId('variant-qty-large')).toHaveValue(0.3));
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls.at(-1)[3].lines).toHaveLength(1);
  });

  it('keeps a size-only line on Ingredients — "only for Large" is still an ingredient, not packaging', async () => {
    mockGet.mockResolvedValue(payload([
      { ingredientId: 'i1', name: 'Milk', qty: 0.1, unit: 'litre', variants: null, when: { orderType: null, variantKey: 'large' } },
    ]));
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.1')).toBeInTheDocument());
    expect(screen.getByTestId('condition-variant')).toHaveValue('large');
  });

  it('a line does not vanish from the tab it is being edited on when a condition is set', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /only sometimes/i }));
    await userEvent.selectOptions(screen.getByTestId('condition-order-type'), 'delivery');
    expect(screen.getByDisplayValue('0.2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls.at(-1)[3].lines[0].when.orderType).toBe('delivery');
  });

  it('shows what the dish already takes from its category, and saves only the dish\'s own lines', async () => {
    mockGet.mockResolvedValue({ data: {
      exists: false, scope: 'item', match: 'd1', yield: 1, lines: [],
      variantOptions: [],
      fromCategory: { name: 'Cake Bowl', lines: [
        { ingredientId: 'i2', name: 'Brownie', qty: 1, unit: 'piece', variants: null, when: { orderType: null, variantKey: null } },
      ] },
    } });
    open();
    const panel = await screen.findByTestId('from-category');
    expect(panel).toHaveTextContent(/cake bowl/i);
    expect(panel).toHaveTextContent(/brownie/i);
    await userEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '15');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const lines = mockSave.mock.calls.at(-1)[3].lines;
    expect(lines).toHaveLength(1);
    expect(lines[0].ingredientId).toBe('i1');
  });
});
