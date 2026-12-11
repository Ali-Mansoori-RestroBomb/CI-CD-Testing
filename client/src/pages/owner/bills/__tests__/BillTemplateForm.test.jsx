import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BillTemplateForm from '../BillTemplateForm.jsx';

const TODAY = '2026-10-23';

describe('BillTemplateForm', () => {
  test('first reminder hint: due day already passed this month -> next month', async () => {
    render(<BillTemplateForm todayYmd={TODAY} onSave={vi.fn()} onCancel={() => {}} />);
    const due = screen.getByLabelText('Due day of month');
    await userEvent.clear(due);
    await userEvent.type(due, '5');
    expect(screen.getByText('First reminder: 5 Nov 2026')).toBeInTheDocument();
    await userEvent.clear(due);
    await userEvent.type(due, '25');
    expect(screen.getByText('First reminder: 25 Oct 2026')).toBeInTheDocument();
  });

  test('quarterly bill: picks the first month from a Jan-Dec list and posts a number', async () => {
    const onSave = vi.fn().mockResolvedValue();
    render(<BillTemplateForm todayYmd={TODAY} onSave={onSave} onCancel={() => {}} />);
    await userEvent.type(screen.getByLabelText('Name'), 'Water');
    expect(screen.queryByLabelText('First month')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Repeats'), 'quarterly');
    await userEvent.selectOptions(screen.getByLabelText('First month'), 'January');
    // Jan / Apr / Jul / Oct on the 1st — Oct 1 has passed, so January.
    expect(screen.getByText('First reminder: 1 Jan 2027')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ cycle: 'quarterly', startMonth: 1 }));
  });

  test('editing a yearly bill shows its stored month', () => {
    render(<BillTemplateForm initial={{ _id: 'B1', name: 'Licence', kind: 'other', cycle: 'yearly', startMonth: 4, dueDay: 10 }} onSave={vi.fn()} onCancel={() => {}} />);
    expect(screen.getByLabelText('First month')).toHaveValue('4');
  });

  test('clearing the usual amount on edit sends null', async () => {
    const onSave = vi.fn().mockResolvedValue();
    render(<BillTemplateForm initial={{ _id: 'B1', name: 'Rent', kind: 'rent', cycle: 'monthly', dueDay: 5, usualAmount: 4200 }} onSave={onSave} onCancel={() => {}} />);
    await userEvent.clear(screen.getByLabelText('Usual amount'));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ usualAmount: null }));
  });
});
