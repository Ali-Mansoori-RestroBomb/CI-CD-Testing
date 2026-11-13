/**
 * B8.1 (#217) + B9.8 (#226) — the stock note's mark, on the row it is about.
 *
 * The stock source is the first thing that names a row, so this is where the
 * mark stops being plumbing. What matters: a row with no note renders nothing
 * at all, and the marked row opens its own note without another request.
 */
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { api, restaurant } = vi.hoisted(() => ({
  api: { fetchStrip: vi.fn(), markNoteRead: vi.fn() },
  restaurant: { current: { _id: 'r1', flags: { chotuNotes: true } } },
}));
vi.mock('../../../api/chotu.js', () => api);
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => restaurant.current }));
vi.mock('../../../api/unifiedInventory.js', () => ({
  adjustIngredientStock: vi.fn(), acceptSuggestedPar: vi.fn(), acceptAllSuggestedPars: vi.fn(),
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));

import InventoryTable from '../InventoryTable.jsx';

const row = (id, name) => ({ _id: id, name, category: 'Dairy', unit: 'kg', currentStock: 2, minimumStock: 5, costPerUnit: 300 });
const note = (over = {}) => ({
  id: 'n1', kind: 'alert', topic: 'stock', severity: 'urgent', title: '',
  body: 'Paneer khatam ho gaya.', status: 'unread', createdAt: new Date().toISOString(),
  deepLink: null, ...over,
});

const draw = () => render(
  <MemoryRouter>
    <InventoryTable restaurantId="r1" rows={[row('i1', 'Paneer'), row('i2', 'Rice')]} />
  </MemoryRouter>,
);

beforeEach(() => {
  api.fetchStrip.mockReset();
  api.markNoteRead.mockReset();
  restaurant.current = { _id: 'r1', flags: { chotuNotes: true } };
});

describe('a mark on an ingredient row', () => {
  it('appears on the ingredient the note names, and on no other row', async () => {
    api.fetchStrip.mockResolvedValue({
      note: note(), more: 0, marks: [{ refType: 'ingredient', refId: 'i1', note: note() }],
    });
    draw();
    const marks = await screen.findAllByRole('button', { name: /Chotu:/ });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveAccessibleName(/Paneer khatam/);
  });

  it('opens that note in place, with no second request', async () => {
    api.fetchStrip.mockResolvedValue({
      note: note(), more: 0, marks: [{ refType: 'ingredient', refId: 'i1', note: note() }],
    });
    draw();
    const mark = await screen.findByRole('button', { name: /Chotu:/ });
    api.fetchStrip.mockClear();
    await act(async () => { mark.click(); });
    expect(screen.getByText('Paneer khatam ho gaya.')).toBeInTheDocument();
    expect(api.fetchStrip).not.toHaveBeenCalled();
  });

  it('no marks: the table looks exactly as it did before Chotu existed', async () => {
    api.fetchStrip.mockResolvedValue({ note: null, more: 0, marks: [] });
    draw();
    await waitFor(() => expect(api.fetchStrip).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Chotu:/ })).not.toBeInTheDocument();
    expect(screen.getByText('Paneer')).toBeInTheDocument();
  });

  it('a store without the flag never asks, and the table still renders', async () => {
    restaurant.current = { _id: 'r1', flags: { chotuNotes: false } };
    draw();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(api.fetchStrip).not.toHaveBeenCalled();
  });

  it('a failed strip call never costs the table its rows', async () => {
    api.fetchStrip.mockRejectedValue(new Error('503'));
    draw();
    await waitFor(() => expect(api.fetchStrip).toHaveBeenCalled());
    expect(screen.getByText('Paneer')).toBeInTheDocument();
    expect(screen.getByText('Rice')).toBeInTheDocument();
  });

  it('a mark for a row that is not on this page shows nowhere', async () => {
    api.fetchStrip.mockResolvedValue({
      note: note(), more: 0, marks: [{ refType: 'ingredient', refId: 'not-here', note: note() }],
    });
    draw();
    await waitFor(() => expect(api.fetchStrip).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Chotu:/ })).not.toBeInTheDocument();
  });
});
