import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../api/stockV2.js', () => ({ ingredientHistory: vi.fn() }));
import * as api from '../../../../../api/stockV2.js';
import IngredientHistory from '../IngredientHistory.jsx';

const wrap = () => render(<MemoryRouter><IngredientHistory restaurantId="r1" ingredientId="i1" unit="litre" /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  api.ingredientHistory.mockResolvedValueOnce({ data: { rows: [
    { _id: 'a', type: 'purchase', quantity: 24, createdAt: '2026-10-01T10:00:00Z', source: { kind: 'bill', label: 'Bill INV-123 · Hyperpure', billId: 'b1' } },
    { _id: 'b', type: 'consumption', quantity: -1.5, createdAt: '2026-10-01T12:00:00Z', source: null },
    { _id: 'c', type: 'waste', quantity: -0.25, createdAt: '2026-10-01T13:00:00Z', source: null },
    { _id: 'e', type: 'purchase', quantity: -3, createdAt: '2026-10-01T14:00:00Z', source: { kind: 'bill_void', label: 'Voided bill X-1', billId: 'b2' } },
  ], nextCursor: 'cur1' } });
});

describe('IngredientHistory', () => {
  it('(a) shows dated signed rows and a bill chip that opens the bill', async () => {
    wrap();
    expect(await screen.findByText('+24 litre')).toBeInTheDocument();
    expect(screen.getByText('−1.5 litre')).toBeInTheDocument();
    const chip = screen.getByRole('link', { name: 'Bill INV-123 · Hyperpure' });
    expect(chip).toHaveAttribute('href', '/inventory/bills?bill=b1');
    expect(screen.getByText('Used')).toBeInTheDocument();
    expect(screen.getByText('Wasted')).toBeInTheDocument();
    expect(screen.getByText('Bill voided')).toBeInTheDocument();
  });

  it('(b) filter chips and Load more pass type and cursor', async () => {
    wrap();
    await screen.findByText('+24 litre');
    api.ingredientHistory.mockResolvedValueOnce({ data: { rows: [{ _id: 'd', type: 'purchase', quantity: 5, createdAt: '2026-09-30T10:00:00Z', source: null }], nextCursor: null } });
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(api.ingredientHistory).toHaveBeenLastCalledWith('r1', 'i1', { limit: 20, before: 'cur1' }));
    expect(await screen.findByText('+5 litre')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    api.ingredientHistory.mockResolvedValueOnce({ data: { rows: [], nextCursor: null } });
    fireEvent.click(screen.getByRole('button', { name: 'In' }));
    await waitFor(() => expect(api.ingredientHistory).toHaveBeenLastCalledWith('r1', 'i1', { limit: 20, type: 'purchase' }));
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
  });

  it('(c) a load error is shown, not swallowed', async () => {
    api.ingredientHistory.mockReset();
    api.ingredientHistory.mockRejectedValue(new Error('x'));
    wrap();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load history');
  });
});
