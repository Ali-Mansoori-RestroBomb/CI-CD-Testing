// Quick add (cash drawer): the "Paid by" mode chips must reach createExpense —
// previously every entry was hardcoded paymentMode:'cash', so UPI/card expenses
// couldn't be recorded from the drawer at all.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockAxiosGet = vi.fn(() => Promise.resolve({ data: [] }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: (...args) => mockAxiosGet(...args) },
}));

const mockListStock = vi.fn(() => Promise.resolve({
  data: { rows: [{ _id: 'ingV2-1', name: 'Tomato', unit: 'kg' }, { _id: 'ingV2-2', name: 'Onion', unit: 'kg' }] },
}));
vi.mock('../../../api/stockV2.js', () => ({
  listStock: (...args) => mockListStock(...args),
}));

const createExpenseMock = vi.fn(() => Promise.resolve({ data: {} }));
vi.mock('../../../api/expenses.js', () => ({
  createExpense: (...args) => createExpenseMock(...args),
  listExpenseCategories: vi.fn(() => Promise.resolve({
    data: { categories: [
      { _id: 'c1', name: 'Utilities', kind: 'expense', pnlGroup: 'opex' },
      { _id: 'cp', name: 'Petty Cash / Miscellaneous', kind: 'expense', pnlGroup: 'operating' },
      { _id: 'cs', name: 'Salary / Wages', kind: 'expense', pnlGroup: 'labour' },
      { _id: 'w1', name: 'Owner withdrawal', kind: 'withdrawal' },
    ] },
  })),
}));
vi.mock('../expenses/VendorPicker.jsx', () => ({ default: () => null }));

import QuickAdd from './QuickAdd.jsx';
import { pickOption } from '../../../test-utils/pickOption.js';
import { RestaurantProvider } from '../../../context/RestaurantContext.jsx';

const withQuickAddCfg = (quickAdd, ui) => (
  <RestaurantProvider restaurant={{ settings: { cashRegister: { quickAdd } } }}>{ui}</RestaurantProvider>
);

beforeEach(() => { createExpenseMock.mockClear(); mockAxiosGet.mockClear(); mockListStock.mockClear(); });

async function openExpenseModal() {
  render(<QuickAdd rid="r1" onAdded={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '+ Expense' }));
  await waitFor(() => expect(screen.getByText('Paid by')).toBeInTheDocument());
  fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '250' } });
  await waitFor(() => expect(screen.getByRole('combobox')).toBeInTheDocument());
  pickOption(screen.getByRole('combobox'), 'c1');
}

describe('QuickAdd payment mode', () => {
  it('defaults to cash', async () => {
    await openExpenseModal();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createExpenseMock).toHaveBeenCalled());
    expect(createExpenseMock.mock.calls[0][1].paymentMode).toBe('cash');
  });

  it('sends the picked mode (UPI) and shows the no-drawer-impact hint', async () => {
    await openExpenseModal();
    fireEvent.click(screen.getByRole('radio', { name: 'UPI' }));
    expect(screen.getByText(/won't change cash in drawer/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createExpenseMock).toHaveBeenCalled());
    expect(createExpenseMock.mock.calls[0][1].paymentMode).toBe('upi');
  });

  it('personal use (withdrawal) also carries the picked mode', async () => {
    render(<QuickAdd rid="r1" onAdded={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Personal use' }));
    await waitFor(() => expect(screen.getByText('Paid by')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Bank' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createExpenseMock).toHaveBeenCalled());
    const body = createExpenseMock.mock.calls[0][1];
    expect(body.type).toBe('withdrawal');
    expect(body.paymentMode).toBe('bank');
  });
});


describe('QuickAdd petty cash', () => {
  it('ticking Petty cash books the expense under the petty category (no category pick needed)', async () => {
    render(<QuickAdd rid="r1" onAdded={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Expense' }));
    await waitFor(() => expect(screen.getByLabelText(/this is petty cash/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '80' } });
    fireEvent.click(screen.getByLabelText(/this is petty cash/i));
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument(); // category select hidden
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createExpenseMock).toHaveBeenCalled());
    expect(createExpenseMock.mock.calls[0][1].category).toBe('cp');
  });

  it('unticked: category is still required as before', async () => {
    render(<QuickAdd rid="r1" onAdded={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Expense' }));
    await waitFor(() => expect(screen.getByRole('combobox')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/pick a category/i)).toBeInTheDocument();
    expect(createExpenseMock).not.toHaveBeenCalled();
  });
});


describe('QuickAdd direct petty-cash button', () => {
  it('+ Petty cash opens the expense modal pre-ticked and books to the petty category', async () => {
    render(<QuickAdd rid="r1" onAdded={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Petty cash' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Petty cash' })).toBeInTheDocument());
    expect(screen.getByLabelText(/this is petty cash/i)).toBeChecked();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createExpenseMock).toHaveBeenCalled());
    expect(createExpenseMock.mock.calls[0][1].category).toBe('cp');
  });
});


describe('QuickAdd petty fund top-up', () => {
  it('Add money to fund posts a cash DEPOSIT under the petty category', async () => {
    render(<QuickAdd rid="r1" onAdded={() => {}} pettyBalance={120} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Petty cash' }));
    await waitFor(() => expect(screen.getByLabelText(/this is petty cash/i)).toBeChecked());
    expect(screen.getByText(/fund: ₹120/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /add money to fund/i }));
    expect(screen.queryByText('Paid by')).not.toBeInTheDocument(); // top-up is cash by definition
    fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(createExpenseMock).toHaveBeenCalled());
    const body = createExpenseMock.mock.calls[0][1];
    expect(body.type).toBe('deposit');
    expect(body.paymentMode).toBe('cash');
    expect(body.category).toBe('cp');
  });

  it('spending more than the fund shows a warning', async () => {
    render(<QuickAdd rid="r1" onAdded={() => {}} pettyBalance={100} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Petty cash' }));
    await waitFor(() => expect(screen.getByLabelText(/this is petty cash/i)).toBeChecked());
    fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '250' } });
    expect(screen.getByText(/more than the petty fund/i)).toBeInTheDocument();
  });
});


describe('QuickAdd per-restaurant button config (settings.cashRegister.quickAdd)', () => {
  it('defaults (no restaurant context): petty shown, salary hidden', () => {
    render(<QuickAdd rid="r1" onAdded={() => {}} />);
    expect(screen.getByRole('button', { name: '+ Petty cash' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Salary / Wages' })).not.toBeInTheDocument();
  });

  it('pettyCash:false hides the button AND the in-modal petty toggle', async () => {
    render(withQuickAddCfg({ pettyCash: false, salary: true }, <QuickAdd rid="r1" onAdded={() => {}} />));
    expect(screen.queryByRole('button', { name: '+ Petty cash' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Expense' }));
    await waitFor(() => expect(screen.getByRole('combobox')).toBeInTheDocument());
    expect(screen.queryByLabelText(/this is petty cash/i)).not.toBeInTheDocument();
  });

  it('salary:true adds + Salary / Wages which books straight to the salary category', async () => {
    render(withQuickAddCfg({ pettyCash: false, salary: true }, <QuickAdd rid="r1" onAdded={() => {}} />));
    fireEvent.click(screen.getByRole('button', { name: '+ Salary / Wages' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Salary / Wages' })).toBeInTheDocument());
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument(); // category locked, no picker
    fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '5000' } });
    fireEvent.change(screen.getByLabelText(/what for/i), { target: { value: 'July salary' } });
    fireEvent.change(screen.getByLabelText(/paid to \(staff\)/i), { target: { value: 'Ramesh' } });
    fireEvent.click(screen.getByRole('radio', { name: 'UPI' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createExpenseMock).toHaveBeenCalled());
    const body = createExpenseMock.mock.calls[0][1];
    expect(body.type).toBe('expense');
    expect(body.category).toBe('cs');
    expect(body.subCategory).toBe('July salary');
    expect(body.paidTo).toBe('Ramesh');
    expect(body.paymentMode).toBe('upi');
  });
});


// Task 8 made a v2 outlet's expense stock purchases move IngredientV2 stock
// using the ids in inventoryItems — so on v2 the "+ Stock purchase" picker
// must offer IngredientV2 ids (from listStock), never the legacy ones.
describe('QuickAdd stock purchase — v2 ingredient picker', () => {
  const withV2 = (ui) => (
    <RestaurantProvider restaurant={{ flags: { inventoryV2: true } }}>{ui}</RestaurantProvider>
  );

  it('lists ingredient names from listStock, and never requests the legacy URL', async () => {
    render(withV2(<QuickAdd rid="r1" onAdded={() => {}} />));
    fireEvent.click(screen.getByRole('button', { name: '+ Stock purchase' }));
    await waitFor(() => expect(mockListStock).toHaveBeenCalledWith('r1'));

    pickOption(screen.getByRole('combobox', { name: 'Ingredient' }), 'ingV2-1');
    expect(screen.getByRole('combobox', { name: 'Ingredient' })).toHaveTextContent('Tomato');

    const legacyCalls = mockAxiosGet.mock.calls.filter(([url]) => String(url).includes('/inventory/ingredients'));
    expect(legacyCalls).toHaveLength(0);
  });

  it('sends the v2 ingredient id in inventoryItems on save', async () => {
    render(withV2(<QuickAdd rid="r1" onAdded={() => {}} />));
    fireEvent.click(screen.getByRole('button', { name: '+ Stock purchase' }));
    await waitFor(() => expect(mockListStock).toHaveBeenCalledWith('r1'));

    pickOption(screen.getByRole('combobox', { name: 'Ingredient' }), 'ingV2-1');
    fireEvent.change(screen.getByLabelText(/amount paid/i), { target: { value: '80' } });
    fireEvent.change(screen.getByPlaceholderText('Qty'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(createExpenseMock).toHaveBeenCalled());
    const body = createExpenseMock.mock.calls[0][1];
    expect(body.inventoryItems).toMatchObject([{ ingredientId: 'ingV2-1', quantity: 2, amount: 80 }]);
  });
});
