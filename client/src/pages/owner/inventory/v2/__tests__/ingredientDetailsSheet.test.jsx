/**
 * Edit details / Add ingredient.
 *
 * Assertions:
 *   1. Edit mode pre-fills from the row and exposes the three v2 fields
 *   2. Edit mode has no stock field — stock moves only through the ledger
 *   3. Edit sends the whole form on every save — no stock field, ever — and the
 *      server whitelists what it writes, so resending unchanged values is harmless
 *   4. Create mode offers an opening balance and posts name/unit/stock
 *   5. Delete asks first, then calls the API and reloads
 *   6. No emoji
 *   7. Neither mode sends `kind` — updateIngredient's whitelist doesn't read
 *      it and neither mode renders a control for it (Finding 6, whole-branch
 *      review)
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPost = vi.fn(() => Promise.resolve({ data: { _id: 'new-1' } }));
const mockPatch = vi.fn(() => Promise.resolve({ data: { ok: true } }));
const mockDelete = vi.fn(() => Promise.resolve({ data: { ok: true, softDeleted: true } }));

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...args) => mockPost(...args),
    patch: (...args) => mockPatch(...args),
    delete: (...args) => mockDelete(...args),
  },
}));

import IngredientDetailsSheet from '../IngredientDetailsSheet.jsx';

const ROW = {
  _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300,
  location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false,
};
const noop = () => {};

beforeEach(() => vi.clearAllMocks());

describe('IngredientDetailsSheet — edit mode', () => {
  it('pre-fills and exposes yield, location and cadence', () => {
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.getByLabelText(/^name$/i)).toHaveValue('Paneer');
    expect(screen.getByLabelText(/yield/i)).toHaveValue(100);
    expect(screen.getByLabelText(/location/i)).toHaveValue('walk-in');
    expect(screen.getByLabelText(/count cadence/i)).toHaveValue('daily');
  });

  it('has no stock field', () => {
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.queryByLabelText(/current stock/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/opening balance/i)).not.toBeInTheDocument();
  });

  it('patches the changed fields', async () => {
    const onChanged = vi.fn();
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/yield/i), { target: { value: '85' } });
    fireEvent.change(screen.getByLabelText(/count cadence/i), { target: { value: 'weekly' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    const [url, body] = mockPatch.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/ingredients/i2');
    expect(body).toMatchObject({ yieldPercent: 85, countCadence: 'weekly' });
    expect(body.stock).toBeUndefined();
    expect(body.kind).toBeUndefined();
    expect(onChanged).toHaveBeenCalled();
  });

  it('confirms before deleting, then calls the API', async () => {
    const onChanged = vi.fn();
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);

    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    expect(mockDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /yes, delete/i }));
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('/restaurants/rest-1/inventory/v2/ingredients/i2'));
    expect(onChanged).toHaveBeenCalled();
  });
});

describe('IngredientDetailsSheet — create mode', () => {
  it('offers an opening balance and posts the new ingredient', async () => {
    render(<IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Onion' } });
    fireEvent.change(screen.getByLabelText(/^unit$/i), { target: { value: 'kg' } });
    fireEvent.change(screen.getByLabelText(/opening balance/i), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/ingredients');
    expect(body).toMatchObject({ name: 'Onion', unit: 'kg', stock: 12 });
    // The server's own default for a missing kind is 'bought' (createIngredientHandler
    // in ingredient.controller.js), the same as this form's only possible value — so
    // not sending it changes nothing the operator can do until Slice 5 adds a control.
    expect(body.kind).toBeUndefined();
  });

  it('has no Delete button', () => {
    render(<IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.queryByRole('button', { name: /^delete$/i })).not.toBeInTheDocument();
  });

  it('renders no emoji', () => {
    const { container } = render(
      <IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
