import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CloseDrawerSheet from './CloseDrawerSheet.jsx';

vi.mock('../../../api/cashRegister.js', () => ({ closeShift: vi.fn(() => Promise.resolve({ data: {} })) }));

describe('CloseDrawerSheet', () => {
  it('sums denominations and shows a short variance', () => {
    const current = { cash: { expected: 10450 } };
    render(<CloseDrawerSheet rid="r1" current={current} onClose={() => {}} onClosed={() => {}} />);
    // enter 20 × ₹500 = 10,000
    fireEvent.change(screen.getByLabelText('₹500 count'), { target: { value: '20' } });
    expect(screen.getByTestId('counted-total').textContent).toContain('10,000');
    // expected 10,450 → short 450
    expect(screen.getByTestId('variance').textContent).toMatch(/Short ₹450/);
  });
});
