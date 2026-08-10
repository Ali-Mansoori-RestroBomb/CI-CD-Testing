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

const ROWS = [
  { _id: 'i1', name: 'Rice', unit: 'kg', kind: 'bought', stock: 0, par: 2, cost: 60, status: 'out', value: 0, location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false },
  { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300, status: 'low', value: 1200, location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
  { _id: 'i3', name: 'Sambar', unit: 'litre', kind: 'made', stock: 12, par: 4, cost: 40, status: 'ok', value: 480, location: 'prep-line', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
];

const PAYLOAD = {
  rows: ROWS,
  summary: { total: 3, outCount: 1, lowCount: 1, valueOnShelf: 1680 },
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

  it('filters by name and reports how many of how many are showing', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'pan' } });

    expect(screen.getByText('Paneer')).toBeInTheDocument();
    expect(screen.queryByText('Rice')).not.toBeInTheDocument();
    expect(screen.getByTestId('showing-count')).toHaveTextContent('Showing 1 of 3');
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
