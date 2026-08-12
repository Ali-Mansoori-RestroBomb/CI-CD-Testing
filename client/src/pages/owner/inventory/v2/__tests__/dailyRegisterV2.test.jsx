/**
 * Daily register (v2).
 *
 * Assertions:
 *   1. Rows render grouped under location headings, in server order
 *   2. "Showing N of M" tells the operator the short list is deliberate
 *   3. Each row shows what it should be
 *   4. A loading state, and a server error surfaced
 *   5. The dark-flag 403 reads as "not switched on", not as a crash
 *   6. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockGet = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...a) => mockGet(...a),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true, dailyRegisterV2: true } }),
}));

import DailyRegisterV2 from '../DailyRegisterV2.jsx';

const PAYLOAD = {
  date: '2026-08-11',
  status: 'draft',
  rows: [
    { ingredientId: 'i1', name: 'Gin', unit: 'litre', location: 'bar', opening: 4, purchases: 0, theoretical: 1, expected: 3, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
    { ingredientId: 'i2', name: 'Atta', unit: 'kg', location: 'dry-store', opening: 20, purchases: 5, theoretical: 6, expected: 19, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
    { ingredientId: 'i3', name: 'Paneer', unit: 'kg', location: 'walk-in', opening: 12, purchases: 0, theoretical: 7.5, expected: 4.5, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
  ],
  locations: ['bar', 'dry-store', 'walk-in'],
  summary: { due: 3, total: 187, counted: 0, amber: 0, red: 0 },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue({ data: PAYLOAD });
});

/** The screen renders a <Link> for "see all", so it needs a router in scope. */
const renderScreen = () => render(<MemoryRouter><DailyRegisterV2 /></MemoryRouter>);

describe('DailyRegisterV2', () => {
  it('groups rows under location headings, in server order', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    const headings = screen.getAllByTestId('location-heading').map((h) => h.textContent);
    expect(headings).toEqual(['bar', 'dry-store', 'walk-in']);

    const barGroup = screen.getByTestId('location-group-bar');
    expect(within(barGroup).getByText('Gin')).toBeInTheDocument();
    expect(within(barGroup).queryByText('Paneer')).not.toBeInTheDocument();
  });

  it('says how many of how many are showing, so a short list is not alarming', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('showing-count')).toHaveTextContent('Showing 3 of 187'));
  });

  it('offers a way out of the short list — spec §5.4 "see all"', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    const link = screen.getByRole('link', { name: /see all/i });
    expect(link).toHaveAttribute('href', '/inventory/stock');
  });

  it('shows what each ingredient should be', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('expected-i3')).toHaveTextContent('4.5'));
  });

  it('surfaces a server error', async () => {
    mockGet.mockRejectedValueOnce({ response: { data: { error: 'No register open for that date' } } });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No register open'));
  });

  it('reads a dark-flag 403 as not switched on', async () => {
    mockGet.mockRejectedValueOnce({
      response: { status: 403, data: { error: 'The daily register is not switched on for this outlet' } },
    });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not switched on/i));
  });

  it('renders no emoji', async () => {
    const { container } = renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
