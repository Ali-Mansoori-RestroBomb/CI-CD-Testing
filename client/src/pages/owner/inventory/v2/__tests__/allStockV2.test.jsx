/**
 * All stock (v2) — the home list.
 *
 * Assertions:
 *   1. Rows render in the order the server returned them — no client re-sort
 *   2. The Low-or-out summary reflects the server's counts
 *   3. Search filters by name and reports "Showing N of M"
 *   4. A mix is marked; a bought ingredient is not
 *   5. Tapping a row opens the action sheet for that row
 *   6. No emoji in rendered output
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockGet = vi.fn();
const mockPost = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true } }),
}));

// Stock/par/cost/value are chosen so the server order (out, low, ok — Rice,
// Paneer, Sambar) does not coincide with an ascending or descending sort of
// any of these fields, and name is already non-alphabetical (Paneer < Rice
// alphabetically). A client-side sort by any of them would visibly reorder
// this fixture, which is the point: the "renders rows in the server order"
// test below must fail if the client ever re-sorts.
const ROWS = [
  { _id: 'i1', name: 'Rice', unit: 'kg', kind: 'bought', stock: 0, par: 3, cost: 60, status: 'out', value: 0, location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false },
  { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 9, par: 12, cost: 300, status: 'low', value: 2700, location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
  { _id: 'i3', name: 'Sambar', unit: 'litre', kind: 'made', stock: 5, par: 4, cost: 40, status: 'ok', value: 200, location: 'prep-line', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
];

const PAYLOAD = {
  rows: ROWS,
  summary: { total: 3, outCount: 1, lowCount: 1, valueOnShelf: 2900 },
};

import AllStockV2 from '../AllStockV2.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue({ data: PAYLOAD });
});

describe('AllStockV2', () => {
  it('renders rows in the server order', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());
    const names = screen.getAllByTestId('stock-row-name').map((n) => n.textContent);
    expect(names).toEqual(['Rice', 'Paneer', 'Sambar']);
  });

  it('shows the low-or-out summary from the server', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByTestId('summary-out')).toHaveTextContent('1'));
    expect(screen.getByTestId('summary-low')).toHaveTextContent('1');
  });

  it('filters by name, preserving server order, and reports how many of how many are showing', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    // 'e' matches Rice and Paneer but not Sambar (no 'e' in "sambar"), so this
    // exercises a real filter (2 of 3), not a vacuous one. Server order for
    // this pair is Rice-then-Paneer, which is the *opposite* of alphabetical
    // (Paneer < Rice) — so a filter implementation that (re)sorts by name
    // inside the filter branch, rather than only filtering, would flip the
    // order and this assertion would catch it even though the earlier
    // "server order" test (a 3-row, no-filter render) could not.
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'e' } });

    expect(screen.queryByText('Sambar')).not.toBeInTheDocument();
    const names = screen.getAllByTestId('stock-row-name').map((n) => n.textContent);
    expect(names).toEqual(['Rice', 'Paneer']);
    expect(screen.getByTestId('showing-count')).toHaveTextContent('Showing 2 of 3');
  });

  it('marks a mix and leaves a bought ingredient unmarked', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Sambar')).toBeInTheDocument());
    expect(screen.getByTestId('kind-badge-i3')).toHaveTextContent(/mix/i);
    expect(screen.queryByTestId('kind-badge-i2')).not.toBeInTheDocument();
  });

  it('opens the action sheet for the row that was tapped', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('stock-row-i2'));

    const sheet = await screen.findByRole('dialog');
    expect(sheet).toHaveTextContent('Paneer');
    expect(screen.getByRole('button', { name: /count it/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add stock/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log waste/i })).toBeInTheDocument();
  });

  it('renders no emoji', async () => {
    const { container } = render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
