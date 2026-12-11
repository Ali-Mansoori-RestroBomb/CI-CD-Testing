/**
 * The stock-purchase ingredient picker on a v2 outlet.
 *
 * Task 8 made an expense stock purchase on a v2 outlet move IngredientV2
 * stock using the ids in `inventoryItems` — so on v2 the picker must list
 * IngredientV2 ids (from `listStock`), never the legacy
 * `/inventory/ingredients` ids. This is a separate file (not added to
 * RecordExpenseForm.test.jsx) because it needs the authStore + restaurant
 * context mocked a particular way (owner role, `flags.inventoryV2: true`)
 * that the legacy suite deliberately leaves unmocked.
 */
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/expenses.js', () => ({
  createExpense: vi.fn(() => Promise.resolve({ data: { _id: 'e1' } })),
  uploadReceipt: vi.fn(() => Promise.resolve({ data: { url: 'https://cdn/r.jpg' } })),
  createExpenseCategory: vi.fn(() => Promise.resolve({ data: { _id: 'cNew', name: 'Marketing', kind: 'expense' } })),
}));
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', name: 'Mary', role: 'owner' } }),
}));

const mockAxiosGet = vi.fn(() => Promise.resolve({ data: {} }));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: (...args) => mockAxiosGet(...args) },
}));

const mockListStock = vi.fn(() => Promise.resolve({
  data: {
    rows: [
      { _id: 'ingV2-1', name: 'Tomato', unit: 'kg' },
      { _id: 'ingV2-2', name: 'Onion', unit: 'kg' },
    ],
  },
}));
vi.mock('../../../../api/stockV2.js', () => ({
  listStock: (...args) => mockListStock(...args),
}));

import { RestaurantProvider } from '../../../../context/RestaurantContext.jsx';
import RecordExpenseForm from '../RecordExpenseForm.jsx';

const CATEGORIES = [{ _id: 'c1', name: 'Vegetables', kind: 'expense' }];
const V2_RESTAURANT = { _id: 'r1', flags: { inventoryV2: true } };

function renderV2() {
  return render(
    <RestaurantProvider restaurant={V2_RESTAURANT}>
      <RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />
    </RestaurantProvider>,
  );
}

describe('RecordExpenseForm — v2 ingredient picker', () => {
  beforeEach(() => { mockListStock.mockClear(); mockAxiosGet.mockClear(); });

  it('lists ingredient names from listStock, and never requests the legacy URL', async () => {
    renderV2();
    fireEvent.click(screen.getByLabelText(/stock purchase/i));

    await waitFor(() => expect(mockListStock).toHaveBeenCalledWith('r1'));
    fireEvent.click(screen.getByRole('combobox', { name: /ingredient 1/i }));
    const listbox = screen.getByRole('listbox');
    expect(within(listbox).getByRole('option', { name: 'Tomato' })).toBeInTheDocument();
    expect(within(listbox).getByRole('option', { name: 'Onion' })).toBeInTheDocument();

    const legacyCalls = mockAxiosGet.mock.calls.filter(([url]) => String(url).includes('/inventory/ingredients'));
    expect(legacyCalls).toHaveLength(0);
  });

  it('sends the v2 ingredient id in inventoryItems on save', async () => {
    const { createExpense } = await import('../../../../api/expenses.js');
    renderV2();
    fireEvent.click(screen.getByLabelText(/stock purchase/i));
    await waitFor(() => expect(mockListStock).toHaveBeenCalledWith('r1'));

    fireEvent.click(screen.getByRole('combobox', { name: /ingredient 1/i }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Tomato' }));
    fireEvent.change(screen.getByLabelText(/quantity 1/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/amount 1/i), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    const [, body] = createExpense.mock.calls[0];
    expect(body.inventoryItems).toMatchObject([{ ingredientId: 'ingV2-1', quantity: 2, amount: 80 }]);
  });
});
