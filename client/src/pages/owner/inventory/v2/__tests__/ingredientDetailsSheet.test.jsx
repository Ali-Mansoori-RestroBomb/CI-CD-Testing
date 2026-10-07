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
 *   8. A Buying section offers Supplier (fetched from GET .../inventory/suppliers,
 *      plus "None"), Purchase unit, Pack size and Pack label; saving sends
 *      them, and "None" sends `supplierId: null`, never `''`
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPost = vi.fn(() => Promise.resolve({ data: { _id: 'new-1' } }));
const mockPatch = vi.fn(() => Promise.resolve({ data: { ok: true } }));
const mockDelete = vi.fn(() => Promise.resolve({ data: { ok: true, softDeleted: true } }));
const SUPPLIERS = [{ _id: 's1', name: 'ABC Traders' }, { _id: 's2', name: 'Ramesh Grocers' }];
const mockGet = vi.fn((url) => {
  if (String(url).includes('/suppliers')) return Promise.resolve({ data: SUPPLIERS });
  return Promise.resolve({ data: {} });
});

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: (...args) => mockPatch(...args),
    delete: (...args) => mockDelete(...args),
  },
}));

import IngredientDetailsSheet from '../IngredientDetailsSheet.jsx';

const ROW = {
  _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300,
  location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false,
  supplierId: 's1', purchaseUnit: '', packSize: '', packLabel: '',
};
const noop = () => {};

beforeEach(() => vi.clearAllMocks());

describe('IngredientDetailsSheet — edit mode', () => {
  it('pre-fills and exposes yield, location and cadence', async () => {
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.getByLabelText(/^name$/i)).toHaveValue('Paneer');
    expect(screen.getByLabelText(/yield/i)).toHaveValue(100);
    expect(screen.getByLabelText(/location/i)).toHaveValue('walk-in');
    expect(screen.getByLabelText(/count cadence/i)).toHaveValue('daily');
    await screen.findByRole('option', { name: 'ABC Traders' });
  });

  it('has no stock field', async () => {
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    await screen.findByRole('option', { name: 'ABC Traders' });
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

  it('sends supplier, purchase unit and pack size on save', async () => {
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);

    await screen.findByRole('option', { name: 'ABC Traders' });
    fireEvent.change(screen.getByLabelText(/^supplier$/i), { target: { value: 's1' } });
    fireEvent.change(screen.getByLabelText(/^purchase unit$/i), { target: { value: 'bag' } });
    fireEvent.change(screen.getByLabelText(/pack size/i), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    const [, body] = mockPatch.mock.calls[0];
    expect(body).toMatchObject({ supplierId: 's1', purchaseUnit: 'bag', packSize: 25 });
  });

  it('sends supplierId: null when "None" is chosen', async () => {
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);

    await screen.findByRole('option', { name: 'ABC Traders' });
    fireEvent.change(screen.getByLabelText(/^supplier$/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    const [, body] = mockPatch.mock.calls[0];
    expect(body.supplierId).toBeNull();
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

  it('has no Delete button', async () => {
    render(<IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    await screen.findByRole('option', { name: 'ABC Traders' });
    expect(screen.queryByRole('button', { name: /^delete$/i })).not.toBeInTheDocument();
  });

  it('renders no emoji', async () => {
    const { container } = render(
      <IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />,
    );
    await screen.findByRole('option', { name: 'ABC Traders' });
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});

describe('Supplier options hide deactivated suppliers', () => {
  const MIXED = [{ _id: 's1', name: 'Live Co', isActive: true }, { _id: 's2', name: 'Gone Co', isActive: false }];
  const labels = () => Array.from(document.querySelectorAll('#ing-supplier option')).map((o) => o.textContent);

  it('a new ingredient is offered only active suppliers', async () => {
    mockGet.mockImplementation((url) => String(url).includes('/suppliers')
      ? Promise.resolve({ data: MIXED }) : Promise.resolve({ data: {} }));
    render(<IngredientDetailsSheet row={null} restaurantId="r1" onClose={() => {}} onChanged={() => {}} />);
    await waitFor(() => expect(labels()).toContain('Live Co'));
    expect(labels()).not.toContain('Gone Co');
    expect(labels().some((l) => /inactive/.test(l))).toBe(false);
  });

  it('an ingredient on an inactive supplier keeps it, labelled and selected', async () => {
    mockGet.mockImplementation((url) => String(url).includes('/suppliers')
      ? Promise.resolve({ data: MIXED }) : Promise.resolve({ data: {} }));
    render(<IngredientDetailsSheet row={{ _id: 'i1', name: 'Rice', unit: 'kg', supplierId: 's2' }}
      restaurantId="r1" onClose={() => {}} onChanged={() => {}} />);
    await waitFor(() => expect(labels()).toContain('Gone Co (inactive)'));
    expect(labels()).toContain('Live Co');
    expect(document.querySelector('#ing-supplier').value).toBe('s2');
  });
});

describe('GST suggestion while HSN defaults are disabled', () => {
  it('shows nothing extra when the suggest response says enabled: false', async () => {
    mockGet.mockImplementation((url) => {
      if (String(url).includes('/gst/suggest')) {
        return Promise.resolve({ data: { enabled: false, suggestion: { hsnCode: '0703', ratePercent: 0, description: 'Onions', note: '' } } });
      }
      if (String(url).includes('/suppliers')) return Promise.resolve({ data: SUPPLIERS });
      return Promise.resolve({ data: {} });
    });
    render(<IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Onion' } });
    await waitFor(() => expect(mockGet.mock.calls.some(([u]) => String(u).includes('/gst/suggest'))).toBe(true), { timeout: 2000 });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/Suggested:/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('GST rate')).toHaveValue('');
  });
});

describe('Create mode shows the GST default it will get', () => {
  const ONION = { hsnCode: '0703', ratePercent: 0, description: 'Onions, garlic, leeks, fresh', note: '' };
  beforeEach(() => {
    mockGet.mockImplementation((url) => {
      if (String(url).includes('/gst/suggest')) return Promise.resolve({ data: { enabled: true, suggestion: ONION } });
      if (String(url).includes('/suppliers')) return Promise.resolve({ data: SUPPLIERS });
      return Promise.resolve({ data: {} });
    });
  });

  it('pre-selects the suggestion and, untouched, omits it so the server stores hsn_default', async () => {
    render(<IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Onion' } });
    await waitFor(() => expect(screen.getByLabelText('GST rate')).toHaveValue('0'), { timeout: 2000 });
    expect(screen.getByLabelText('HSN code')).toHaveValue('0703');
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [, body] = mockPost.mock.calls[0];
    expect(body).not.toHaveProperty('gstRatePercent');
    expect(body).not.toHaveProperty('hsnCode');
  });

  it('a rate the owner changed is sent', async () => {
    render(<IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Onion' } });
    await waitFor(() => expect(screen.getByLabelText('GST rate')).toHaveValue('0'), { timeout: 2000 });
    fireEvent.change(screen.getByLabelText('GST rate'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [, body] = mockPost.mock.calls[0];
    expect(body).toMatchObject({ gstRatePercent: 5, hsnCode: '0703' });
  });
});
