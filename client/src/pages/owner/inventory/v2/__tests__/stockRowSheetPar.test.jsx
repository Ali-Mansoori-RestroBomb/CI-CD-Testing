/**
 * StockRowSheet — suggested par block (S13).
 *
 *   S1. With the feature on and a suggestion that differs from par, the sheet
 *       shows it and "Use suggested par" posts, then calls onSaved without
 *       closing, and confirms with the server's par.
 *   S2. A suggestion equal to par shows nothing.
 *   S3. parEnabled false shows nothing.
 *   S4. A failed accept shows the server's error.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import StockRowSheet from '../StockRowSheet.jsx';

const ROW = {
  _id: 'p1', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 0, cost: 300,
  status: 'ok', value: 1200, location: 'walk-in', countCadence: 'daily', yieldPercent: 100,
  isPackaging: false, suggestedPar: 6, suggestedParAt: '2026-09-26T20:30:00Z',
  suggestedParBasis: '1.5 kg/day × 3 days × 1.2',
};

function renderSheet(props = {}) {
  const handlers = { onClose: vi.fn(), onChanged: vi.fn(), onSaved: vi.fn() };
  render(<StockRowSheet row={ROW} restaurantId="rest-1" parEnabled {...handlers} {...props} />);
  return handlers;
}

describe('StockRowSheet — suggested par', () => {
  beforeEach(() => { mockPost.mockReset(); });

  it('S1: accepts the suggestion without closing the sheet', async () => {
    mockPost.mockResolvedValue({ data: { ok: true, par: 6 } });
    const h = renderSheet();
    expect(screen.getByTestId('suggested-par-block').textContent).toContain('Suggested par: 6 kg');
    expect(screen.getByText('1.5 kg/day × 3 days × 1.2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Use suggested par' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      '/restaurants/rest-1/inventory/v2/ingredients/p1/accept-suggested-par'));
    expect(await screen.findByText('Par set to 6 kg.')).toBeTruthy();
    expect(h.onSaved).toHaveBeenCalledTimes(1);
    expect(h.onClose).not.toHaveBeenCalled();
    expect(h.onChanged).not.toHaveBeenCalled();
  });

  it('S2: hides the block when the suggestion equals par', () => {
    renderSheet({ row: { ...ROW, par: 6 } });
    expect(screen.queryByTestId('suggested-par-block')).toBeNull();
  });

  it('S3: hides the block when the plan lacks the feature', () => {
    renderSheet({ parEnabled: false });
    expect(screen.queryByTestId('suggested-par-block')).toBeNull();
  });

  it('S4: shows the server error when accepting fails', async () => {
    mockPost.mockRejectedValue({ response: { data: { error: 'No suggestion available for this ingredient' } } });
    renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Use suggested par' }));
    expect(await screen.findByText('No suggestion available for this ingredient')).toBeTruthy();
  });
});
