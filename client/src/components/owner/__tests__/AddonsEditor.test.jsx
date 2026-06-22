import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import AddonsEditor from '../AddonsEditor.jsx';

function lastCall(fn) { return fn.mock.calls[fn.mock.calls.length - 1][0]; }

// Stateful wrapper so the fully-controlled AddonsEditor re-renders on onChange
function Wrapper({ initialValue = [], onChangeSpy, preparations = [] }) {
  const [value, setValue] = useState(initialValue);
  return (
    <AddonsEditor
      value={value}
      onChange={(next) => {
        setValue(next);
        onChangeSpy(next);
      }}
      preparations={preparations}
    />
  );
}

describe('AddonsEditor', () => {
  it('emits a required single-choice group (max 1, min 1) with custom options', () => {
    const onChange = vi.fn();
    render(<Wrapper initialValue={[]} onChangeSpy={onChange} />);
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
    const initialGroups = [{ id: 'g1', name: 'Extras', required: false, min: 0, max: 1, options: [{ id: 'o1', label: 'Cheese', priceAdjust: 30 }, { id: 'o2', label: 'Olives', priceAdjust: 20 }] }];
    render(<Wrapper initialValue={initialGroups} onChangeSpy={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /^multiple$/i }));
    const groups = lastCall(onChange);
    expect(groups[0].max).toBeGreaterThan(1);
    expect(groups[0].required).toBe(false);
    expect(groups[0].min).toBe(0);
  });

  it('reflects a new value prop on rerender (fully controlled — Fix 1)', () => {
    const onChange = vi.fn();
    const groupA = { id: 'gA', name: 'Roti type', required: false, min: 0, max: 1, options: [] };
    const groupB = { id: 'gB', name: 'Spice level', required: false, min: 0, max: 1, options: [] };

    const { rerender } = render(<AddonsEditor value={[groupA]} onChange={onChange} />);
    // Sanity: group A is visible initially
    expect(screen.getByDisplayValue('Roti type')).toBeTruthy();

    // Simulate parent switching to a different menu item with group B
    rerender(<AddonsEditor value={[groupB]} onChange={onChange} />);

    // The editor must now show the new value, not the stale snapshot
    expect(screen.getByDisplayValue('Spice level')).toBeTruthy();
    expect(screen.queryByDisplayValue('Roti type')).toBeNull();
  });

  it('renders a "links to prep" select per option when preparations are provided and emits preparationId', () => {
    const onChange = vi.fn();
    const initialGroups = [{
      id: 'g1',
      name: 'Extras',
      required: false,
      min: 0,
      max: 1,
      options: [{ id: 'o1', label: 'Cheese', priceAdjust: 30, preparationId: '' }],
    }];
    render(
      <Wrapper
        initialValue={initialGroups}
        onChangeSpy={onChange}
        preparations={[{ _id: 'p1', name: 'Cheese prep' }]}
      />
    );

    // The prep select must be present
    const prepSelect = screen.getByLabelText('links to prep');
    expect(prepSelect).toBeTruthy();

    // Select 'Cheese prep'
    fireEvent.change(prepSelect, { target: { value: 'p1' } });

    // Emitted groups must carry preparationId: 'p1' on the option
    const emitted = lastCall(onChange);
    expect(emitted[0].options[0].preparationId).toBe('p1');
    // Other option fields must be preserved
    expect(emitted[0].options[0].label).toBe('Cheese');
    expect(emitted[0].options[0].priceAdjust).toBe(30);
  });

  it('does NOT render a "links to prep" select when preparations prop is empty (default)', () => {
    const onChange = vi.fn();
    const initialGroups = [{
      id: 'g1',
      name: 'Extras',
      required: false,
      min: 0,
      max: 1,
      options: [{ id: 'o1', label: 'Cheese', priceAdjust: 30 }],
    }];
    render(<Wrapper initialValue={initialGroups} onChangeSpy={onChange} />);

    // No prep select must appear when preparations is empty
    expect(screen.queryByLabelText('links to prep')).toBeNull();
  });
});
