import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RecurrenceEditor from '../RecurrenceEditor.jsx';

describe('RecurrenceEditor', () => {
  it('offers the four kinds as plain choices, not a cron box', async () => {
    render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={() => {}} />);
    const select = screen.getByLabelText(/repeats/i);
    const values = Array.from(select.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(['daily', 'weekly', 'monthly', 'interval']);
  });

  it('asks for days only when weekly', async () => {
    const { rerender } = render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Mon' })).toBeNull();
    rerender(<RecurrenceEditor value={{ kind: 'weekly', daysOfWeek: [] }} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Mon' })).toBeInTheDocument();
  });

  it('reports a chosen weekday upward', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RecurrenceEditor value={{ kind: 'weekly', daysOfWeek: [] }} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Sun' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind: 'weekly', daysOfWeek: [0] }));
  });

  it('warns that a monthly date past 28 will skip short months', async () => {
    // The engine does not clamp — a task on the 31st simply does not occur in
    // September — so the builder has to say so rather than let it surprise
    // someone in February.
    render(<RecurrenceEditor value={{ kind: 'monthly', daysOfMonth: [31] }} onChange={() => {}} />);
    expect(screen.getByText(/months that are shorter/i)).toBeInTheDocument();
  });

  it('asks for an interval and a start date when every-N-days', async () => {
    render(<RecurrenceEditor value={{ kind: 'interval', everyNDays: 3, startDate: '2026-08-10' }} onChange={() => {}} />);
    expect(screen.getByLabelText(/every how many days/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/starting/i)).toBeInTheDocument();
  });
});
