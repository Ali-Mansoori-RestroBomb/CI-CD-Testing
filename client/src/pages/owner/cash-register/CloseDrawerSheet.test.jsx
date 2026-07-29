import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CloseDrawerSheet from './CloseDrawerSheet.jsx';
import { closeShift } from '../../../api/cashRegister.js';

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

  it('warns about open Flash POS token tabs before the drawer is counted', () => {
    const current = { cash: { expected: 0 }, openTokenTabs: { count: 3, total: 640 } };
    render(<CloseDrawerSheet rid="r1" current={current} onClose={() => {}} onClosed={() => {}} />);
    const warn = screen.getByTestId('open-token-tabs');
    expect(warn.textContent).toMatch(/3 open tokens/);
    expect(warn.textContent).toMatch(/640/);
    // Informational only — the close button is still enabled.
    expect(screen.getByRole('button', { name: /close day/i }).disabled).toBe(false);
  });

  it('no open-tab warning when every token was settled', () => {
    const current = { cash: { expected: 0 }, openTokenTabs: { count: 0, total: 0 } };
    render(<CloseDrawerSheet rid="r1" current={current} onClose={() => {}} onClosed={() => {}} />);
    expect(screen.queryByTestId('open-token-tabs')).toBeNull();
  });

  it('no "Float to keep" field by default (standard restaurants)', () => {
    render(<CloseDrawerSheet rid="r1" current={{ cash: { expected: 0 } }} onClose={() => {}} onClosed={() => {}} />);
    expect(screen.queryByLabelText('Float to keep for tomorrow')).toBeNull();
    expect(screen.queryByTestId('cash-to-bank')).toBeNull();
  });

  it('bankOut: shows float input, computes cash-to-bank, and sends retainedFloat', async () => {
    render(<CloseDrawerSheet rid="r1" current={{ cash: { expected: 0 } }} bankOut onClose={() => {}} onClosed={() => {}} />);
    // counted 10 × ₹500 = 5000
    fireEvent.change(screen.getByLabelText('₹500 count'), { target: { value: '10' } });
    // keep ₹1500 float → bank 3500
    fireEvent.change(screen.getByLabelText('Float to keep for tomorrow'), { target: { value: '1500' } });
    expect(screen.getByTestId('cash-to-bank').textContent).toContain('3,500');
    fireEvent.click(screen.getByText('Close day'));
    expect(closeShift).toHaveBeenCalledWith('r1', expect.objectContaining({ actualCash: 5000, retainedFloat: 1500 }));
  });
});
