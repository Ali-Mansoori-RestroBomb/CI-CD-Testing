import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';

vi.mock('../../../../api/expenses.js', () => ({ createExpenseCategory: vi.fn() }));
import CategoryPicker from '../CategoryPicker.jsx';

const CATS = Array.from({ length: 10 }, (_, i) => ({ _id: `c${i}`, name: `Cat ${i}`, kind: 'expense' }))
  .concat([{ _id: 'w1', name: 'Owner draw', kind: 'withdrawal' }]);

function Harness({ kind = 'expense' }) {
  const [v, setV] = useState({ name: '', categoryId: '' });
  return (
    <CategoryPicker restaurantId="r1" kind={kind} categories={CATS}
      value={v.name} categoryId={v.categoryId} onChange={setV} />
  );
}

const options = () => screen.queryAllByRole('listbox').flatMap((l) => [...l.querySelectorAll('li button')].map((b) => b.textContent));

describe('CategoryPicker', () => {
  it('after picking a category, opening the box again lists every category, not just the picked one', () => {
    render(<Harness />);
    const input = screen.getByLabelText('Category');
    fireEvent.focus(input);
    fireEvent.mouseDown(screen.getByText('Cat 3'));
    expect(input.value).toBe('Cat 3');

    fireEvent.mouseDown(document.body); // close
    fireEvent.focus(input);
    expect(options()).toHaveLength(10);
    expect(options()).toContain('Cat 0');
    expect(options()).toContain('Cat 9');
  });

  it('typing still filters the list', () => {
    render(<Harness />);
    const input = screen.getByLabelText('Category');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Cat 7' } });
    expect(options().filter((t) => t.startsWith('Cat'))).toEqual(['Cat 7']);
  });

  it('withdrawal form lists only withdrawal categories', () => {
    render(<Harness kind="withdrawal" />);
    fireEvent.focus(screen.getByLabelText('Category'));
    expect(options()).toEqual(['Owner draw']);
  });
});
