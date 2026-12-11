/**
 * ReportsV2 — the Reports screen shell + Stock report tab.
 *
 * Assertions (brief Step 1):
 *   (a) fetches the v2 stock report for the default range (this month) on mount
 *   (b) renders the three tabs and the frozen stock-report column headers
 *   (c) a row shows its figures via fmt(), with a Consumed cell whose title
 *       breaks the number down into Sold vs Order edits
 *   (d) a row missing a cost is flagged "Cost not set"
 *   (e) choosing a preset refetches; an inverted custom range blocks the fetch
 *   (f) a server error surfaces in role="alert"; an empty range shows its own message
 *   (g) Download CSV builds the exact header row via toCsv
 *   (h) no emoji anywhere in the rendered tree
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGet = vi.fn();

vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'rest-1',
    flags: { inventoryV2: true },
    settings: { timezone: 'Asia/Kolkata', businessDayStart: '17:00' },
  }),
}));

import ReportsV2 from '../ReportsV2.jsx';
import { presetRange } from '../range.js';

// 2026-07-07T19:00:00Z == 00:30 IST on the 8th, which is still the 7th's
// business day for a 17:00 businessDayStart outlet — so "today" here must
// resolve to 2026-07-07, not the browser's calendar date (M3).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-07T19:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

const ROWS = [
  {
    ingredientId: 'i1', name: 'Milk', unit: 'litre', kind: 'bought', location: 'walk-in', isActive: true,
    opening: 10, purchased: 5, produced: 0, sold: 1, orderEdits: 0.5, consumed: 1.5,
    usedInMixes: 0, wasted: 0.2, adjusted: 0, closing: 13.3,
    value: { opening: 100, purchased: 50, consumed: 15, usedInMixes: 0, wasted: 2, closing: 133 },
    costMissing: false,
  },
  {
    ingredientId: 'i2', name: 'Sugar', unit: 'kg', kind: 'bought', location: 'dry-store', isActive: true,
    opening: 0, purchased: 0, produced: 0, sold: 0, orderEdits: 0, consumed: 0,
    usedInMixes: 0, wasted: 0, adjusted: 0, closing: 0,
    value: { opening: 0, purchased: 0, consumed: 0, usedInMixes: 0, wasted: 0, closing: 0 },
    costMissing: true,
  },
];

const PAYLOAD = {
  from: '2026-09-01', to: '2026-09-25', timezone: 'Asia/Kolkata',
  rows: ROWS,
  totals: { value: { opening: 100, purchased: 50, consumed: 15, usedInMixes: 0, wasted: 2, closing: 133 } },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ReportsV2', () => {
  it('(a) fetches the stock report for this month by default', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<ReportsV2 />);

    const expected = presetRange('this_month', '2026-07-07');
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith(
      '/restaurants/rest-1/inventory/v2/reports/stock',
      { params: { from: expected.from, to: expected.to } },
    ));
  });

  it('(b) renders the tabs and the stock-report column headers', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<ReportsV2 />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());

    expect(screen.getByRole('tab', { name: 'Stock report' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Variance' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Waste' })).toBeInTheDocument();

    for (const label of ['Opening', 'Purchased', 'Produced', 'Consumed', 'Used in mixes', 'Wasted', 'Adjusted', 'Closing']) {
      expect(screen.getByRole('columnheader', { name: label })).toBeInTheDocument();
    }
  });

  it("(c) shows a row's figures via fmt with a Consumed title breaking down Sold vs order edits", async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<ReportsV2 />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());

    expect(screen.getByText('13.3')).toBeInTheDocument();
    const consumedCell = screen.getByTitle('Sold 1 · order edits 0.5');
    expect(consumedCell).toHaveTextContent('1.5');
  });

  it('(d) flags a row with no cost set', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<ReportsV2 />);
    await waitFor(() => expect(screen.getByText('Sugar')).toBeInTheDocument());
    expect(screen.getByText('Cost not set')).toBeInTheDocument();
  });

  it('(e) a preset click refetches with that range; an inverted custom range blocks the fetch', async () => {
    mockGet.mockResolvedValue({ data: { ...PAYLOAD, rows: [], totals: { value: {} } } });
    render(<ReportsV2 />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole('button', { name: /^yesterday$/i }));
    const yest = presetRange('yesterday', '2026-07-07');
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    expect(mockGet).toHaveBeenLastCalledWith(
      '/restaurants/rest-1/inventory/v2/reports/stock',
      { params: { from: yest.from, to: yest.to } },
    );

    fireEvent.change(screen.getByLabelText(/^from$/i), { target: { value: '2099-01-01' } });
    expect(await screen.findByText('The start date is after the end date')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('(f) shows a server error in role="alert"', async () => {
    mockGet.mockRejectedValueOnce({ response: { data: { error: 'Report window too large' } } });
    render(<ReportsV2 />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Report window too large');
  });

  it('(f) shows the empty-range message when rows is empty', async () => {
    mockGet.mockResolvedValueOnce({ data: { ...PAYLOAD, rows: [], totals: { value: {} } } });
    render(<ReportsV2 />);
    expect(await screen.findByText('Nothing moved in this range.')).toBeInTheDocument();
  });

  it('(g) Download CSV builds the file with the full header row', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    let blob;
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((b) => { blob = b; return 'blob:mock-url'; });
    URL.revokeObjectURL = vi.fn();

    try {
      render(<ReportsV2 />);
      await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());

      await userEvent.click(screen.getByRole('button', { name: /download csv/i }));

      expect(URL.createObjectURL).toHaveBeenCalled();
      const text = await blob.text();
      const firstLine = text.split('\n')[0];
      expect(firstLine).toBe(
        'Ingredient,Unit,Opening,Purchased,Produced,Sold,Order edits,Consumed,Used in mixes,Wasted,Adjusted,Closing,Opening value,Purchased value,Consumed value,Wasted value,Closing value',
      );
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('(h) renders no emoji', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    const { container } = render(<ReportsV2 />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
