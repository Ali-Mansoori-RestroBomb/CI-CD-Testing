import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/expenses.js', () => ({
  createExpense: vi.fn(() => Promise.resolve({ data: { _id: 'e1' } })),
  uploadReceipt: vi.fn(() => Promise.resolve({ data: { url: 'https://cdn/r.jpg' } })),
  createExpenseCategory: vi.fn(() => Promise.resolve({ data: { _id: 'cNew', name: 'Marketing', kind: 'expense' } })),
}));
import { createExpense, uploadReceipt, createExpenseCategory } from '../../../../api/expenses.js';
import RecordExpenseForm from '../RecordExpenseForm.jsx';

const CATEGORIES = [
  { _id: 'c1', name: 'Rent', kind: 'expense' },
  { _id: 'c2', name: 'Owner Withdrawal / Drawings', kind: 'withdrawal' },
];

// The category combobox is a text input — type a name (matches existing by name, or the
// form auto-creates it on save).
const typeCategory = (name) => fireEvent.change(screen.getByLabelText('Category'), { target: { value: name } });

describe('RecordExpenseForm', () => {
  beforeEach(() => { createExpense.mockClear(); uploadReceipt.mockClear(); createExpenseCategory.mockClear(); });

  it('blocks submit with no amount', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText(/enter an amount/i)).toBeInTheDocument();
    expect(createExpense).not.toHaveBeenCalled();
  });

  it('requires a category for an expense', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText(/choose or type a category/i)).toBeInTheDocument();
    expect(createExpense).not.toHaveBeenCalled();
  });

  it('submits a valid expense (typed category matches existing by name)', async () => {
    const onCreated = vi.fn();
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={onCreated} />);
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '500' } });
    typeCategory('Rent');
    fireEvent.change(screen.getByLabelText(/paid to/i), { target: { value: 'Landlord' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    const [rid, body] = createExpense.mock.calls[0];
    expect(rid).toBe('r1');
    expect(body).toMatchObject({ type: 'expense', amount: 500, category: 'c1', paymentMode: 'cash', paidTo: 'Landlord' });
    expect(body.spentBy).toMatchObject({ name: 'Mary' });
    expect(createExpenseCategory).not.toHaveBeenCalled(); // matched existing, no create
    expect(onCreated).toHaveBeenCalled();
  });

  it('auto-creates a brand-new typed category on save, then uses its id', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '250' } });
    typeCategory('Marketing'); // not in the list
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(createExpenseCategory).toHaveBeenCalledTimes(1));
    expect(createExpenseCategory).toHaveBeenCalledWith('r1', { name: 'Marketing', kind: 'expense' });
    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    expect(createExpense.mock.calls[0][1]).toMatchObject({ category: 'cNew' });
  });

  it('sends the "Used for" text as subCategory', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '80' } });
    typeCategory('Rent');
    fireEvent.change(screen.getByLabelText(/used for/i), { target: { value: 'Gas cylinder' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    expect(createExpense.mock.calls[0][1]).toMatchObject({ category: 'c1', subCategory: 'Gas cylinder' });
  });

  it('clears the typed category when the type changes', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '500' } });
    typeCategory('Rent');
    fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'withdrawal' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText(/choose or type a category/i)).toBeInTheDocument();
    expect(createExpense).not.toHaveBeenCalled();
  });

  it('hides the category + Used-for fields for a deposit', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'deposit' } });
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/used for/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    expect(createExpense.mock.calls[0][1]).toMatchObject({ type: 'deposit', amount: 200 });
  });

  it('hides Paid to and Spent by for a deposit', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" staff={[]} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'deposit' } });
    expect(screen.queryByLabelText(/paid to/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/spent by/i)).not.toBeInTheDocument();
  });

  it('spent-by is a staff dropdown that sends the selected staff id + name', async () => {
    const onCreated = vi.fn();
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" staff={[{ _id: 's1', name: 'Ravi', isActive: true }]} onCreated={onCreated} />);
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '300' } });
    typeCategory('Rent');
    fireEvent.change(screen.getByLabelText(/spent by/i), { target: { value: 's1' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    expect(createExpense.mock.calls[0][1].spentBy).toMatchObject({ staffId: 's1', name: 'Ravi' });
  });
});
