import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi } from 'vitest';
import GstFields from '../GstFields.jsx';

describe('GstFields', () => {
  test('shows the rate options and reports changes', () => {
    const onChange = vi.fn();
    render(<GstFields value={{ hsnCode: '', gstRatePercent: null }} onChange={onChange} suggestion={null} />);
    fireEvent.change(screen.getByLabelText('GST rate'), { target: { value: '5' } });
    expect(onChange).toHaveBeenCalledWith({ hsnCode: '', gstRatePercent: 5 });
    fireEvent.change(screen.getByLabelText('HSN code'), { target: { value: '0405' } });
    expect(onChange).toHaveBeenLastCalledWith({ hsnCode: '0405', gstRatePercent: null });
  });

  test('"Not set" clears the rate to null', () => {
    const onChange = vi.fn();
    render(<GstFields value={{ hsnCode: '', gstRatePercent: 5 }} onChange={onChange} suggestion={null} />);
    fireEvent.change(screen.getByLabelText('GST rate'), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith({ hsnCode: '', gstRatePercent: null });
  });

  test('offers the suggestion and applies it in one tap', () => {
    const onChange = vi.fn();
    render(<GstFields value={{ hsnCode: '', gstRatePercent: null }} onChange={onChange}
      suggestion={{ hsnCode: '0703', ratePercent: 0, description: 'Onions, garlic, leeks, fresh', note: '' }} />);
    expect(screen.getByText(/Suggested: 0% · HSN 0703/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use suggestion' }));
    expect(onChange).toHaveBeenCalledWith({ hsnCode: '0703', gstRatePercent: 0 });
  });

  test('hides the suggestion when it already matches', () => {
    render(<GstFields value={{ hsnCode: '0703', gstRatePercent: 0 }} onChange={() => {}}
      suggestion={{ hsnCode: '0703', ratePercent: 0, description: 'Onions', note: '' }} />);
    expect(screen.queryByRole('button', { name: 'Use suggestion' })).toBeNull();
  });
});
