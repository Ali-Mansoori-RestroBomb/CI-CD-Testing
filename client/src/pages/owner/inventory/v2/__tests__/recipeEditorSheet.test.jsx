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

const open = () => render(
  <RecipeEditorSheet target={TARGET} restaurantId="r1" ingredients={INGREDIENTS} onClose={vi.fn()} onSaved={vi.fn()} />,
);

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
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/collected once per order/i));
  });

  it('adds a line', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
    expect(screen.getAllByLabelText(/^ingredient$/i).length).toBe(2);
  });
});
