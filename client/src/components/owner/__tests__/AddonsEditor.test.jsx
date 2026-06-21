import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AddonsEditor from '../AddonsEditor.jsx';

function lastCall(fn) { return fn.mock.calls[fn.mock.calls.length - 1][0]; }

describe('AddonsEditor', () => {
  it('emits a required single-choice group (max 1, min 1) with custom options', () => {
    const onChange = vi.fn();
    render(<AddonsEditor value={[]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /add a group/i }));
    fireEvent.change(screen.getByLabelText(/group name/i), { target: { value: 'Roti type' } });
    fireEvent.click(screen.getByLabelText(/required/i));               // turn Required on
    fireEvent.click(screen.getByRole('button', { name: /^single$/i })); // ensure Single
    fireEvent.click(screen.getByRole('button', { name: /add option/i }));
    fireEvent.change(screen.getByLabelText(/option label/i), { target: { value: 'Wheat roti' } });
    fireEvent.change(screen.getByLabelText(/option price/i), { target: { value: '0' } });
    const groups = lastCall(onChange);
    expect(groups[0].name).toBe('Roti type');
    expect(groups[0].required).toBe(true);
    expect(groups[0].min).toBe(1);
    expect(groups[0].max).toBe(1);
    expect(groups[0].options[0]).toMatchObject({ label: 'Wheat roti', priceAdjust: 0 });
  });

  it('Multiple sets max > 1', () => {
    const onChange = vi.fn();
    render(<AddonsEditor value={[{ id: 'g1', name: 'Extras', required: false, min: 0, max: 1, options: [{ id: 'o1', label: 'Cheese', priceAdjust: 30 }, { id: 'o2', label: 'Olives', priceAdjust: 20 }] }]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /^multiple$/i }));
    const groups = lastCall(onChange);
    expect(groups[0].max).toBeGreaterThan(1);
    expect(groups[0].required).toBe(false);
    expect(groups[0].min).toBe(0);
  });
});
