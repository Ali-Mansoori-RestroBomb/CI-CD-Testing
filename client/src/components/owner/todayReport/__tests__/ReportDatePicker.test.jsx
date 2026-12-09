import { render, screen, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';
import ReportDatePicker from '../ReportDatePicker.jsx';
import { presetToSelection } from '../../../../utils/reportDates.js';

const TODAY = '2026-06-08';

function setup(props = {}) {
  const onChange = vi.fn();
  render(
    <ReportDatePicker
      value={props.value || presetToSelection('today')}
      resolved={props.resolved || { from: TODAY, to: TODAY, mode: 'day' }}
      today={props.today === undefined ? TODAY : props.today}
      onChange={onChange}
    />
  );
  return { onChange };
}

describe('ReportDatePicker', () => {
  it('shows the current label', () => {
    setup();
    expect(screen.getByText('Today')).toBeInTheDocument();
  });

  it('disables Next when the window reaches today', () => {
    setup();
    expect(screen.getByLabelText('Next period')).toBeDisabled();
  });

  it('enables Next for a past window', () => {
    setup({ resolved: { from: '2026-06-07', to: '2026-06-07' }, value: { kind: 'day', unit: 'day', date: '2026-06-07', label: '7 Jun 2026' } });
    expect(screen.getByLabelText('Next period')).not.toBeDisabled();
  });

  it('selecting a preset calls onChange', () => {
    const { onChange } = setup();
    fireEvent.click(screen.getByRole('button', { name: /today/i, expanded: false })); // open popover
    fireEvent.click(screen.getByText('Yesterday'));      // choose preset
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind: 'preset', preset: 'yesterday', unit: 'day' }));
  });

  it('stepping back calls onChange with the previous day', () => {
    const { onChange } = setup({ resolved: { from: '2026-06-07', to: '2026-06-07' }, value: { kind: 'day', unit: 'day', date: '2026-06-07', label: '7 Jun 2026' } });
    fireEvent.click(screen.getByLabelText('Previous period'));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind: 'day', date: '2026-06-06' }));
  });

  it('rejects an invalid custom range', () => {
    const { onChange } = setup();
    fireEvent.click(screen.getByRole('button', { name: /today/i, expanded: false })); // open popover
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-06-08' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-06-01' } });
    fireEvent.click(screen.getByText('Go'));
    expect(screen.getByText(/on or before/i)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});
