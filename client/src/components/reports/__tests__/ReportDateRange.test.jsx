import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ReportDateRange from '../ReportDateRange.jsx';

describe('ReportDateRange', () => {
  it('emits { preset } when a preset button is clicked', () => {
    const onChange = vi.fn();
    render(<ReportDateRange value={{ preset: 'today' }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /this month/i }));
    expect(onChange).toHaveBeenCalledWith({ preset: 'this_month' });
  });

  it('emits { from, to } when a custom range is applied', () => {
    const onChange = vi.fn();
    render(<ReportDateRange value={{ preset: 'today' }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/from date/i), { target: { value: '2026-07-01' } });
    fireEvent.change(screen.getByLabelText(/to date/i), { target: { value: '2026-07-15' } });
    fireEvent.click(screen.getByRole('button', { name: /^apply$/i }));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-07-01', to: '2026-07-15' });
  });
});
