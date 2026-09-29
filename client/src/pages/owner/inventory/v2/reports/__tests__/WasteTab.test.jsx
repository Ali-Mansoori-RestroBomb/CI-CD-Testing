/**
 * WasteTab — spec R6 (waste grouped by reason, with an ingredient table a
 * reason card filters down to).
 *
 * Assertions (brief Step 1):
 *   (a) fetches the v2 waste report; byReason renders one card per reason
 *       with its label (Spoilage, …, Reason not recorded), entries and ₹.
 *   (b) tapping a reason card filters the table to that reason; tapping it
 *       again clears the filter.
 *   (c) empty rows → "No waste logged in this range."
 *   (d) error → role="alert".
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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

import WasteTab from '../WasteTab.jsx';

const BY_REASON = [
  { reason: 'spoilage', entries: 3, value: 120 },
  { reason: 'not_recorded', entries: 1, value: 40 },
];

const ROWS = [
  { ingredientId: 'i1', name: 'Milk', unit: 'litre', reason: 'spoilage', quantity: 2, value: 120, entries: 3 },
  { ingredientId: 'i2', name: 'Paneer', unit: 'kg', reason: 'not_recorded', quantity: 1, value: 40, entries: 1 },
];

const PAYLOAD = {
  from: '2026-09-01', to: '2026-09-25', timezone: 'Asia/Kolkata',
  byReason: BY_REASON,
  rows: ROWS,
  totals: { value: 160, entries: 4 },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('WasteTab', () => {
  it('(a) fetches the waste report; renders one reason card per reason with label, entries and ₹', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<WasteTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);

    await waitFor(() => expect(mockGet).toHaveBeenCalledWith(
      '/restaurants/rest-1/inventory/v2/reports/waste',
      { params: { from: '2026-09-01', to: '2026-09-25' } },
    ));

    const cards = within(await screen.findByTestId('waste-reason-cards'));
    expect(cards.getByText('Spoilage')).toBeInTheDocument();
    expect(cards.getByText('Reason not recorded')).toBeInTheDocument();
    expect(cards.getByText(/₹120\.00/)).toBeInTheDocument();
    expect(cards.getByText(/₹40\.00/)).toBeInTheDocument();
  });

  it('(b) tapping a reason card filters the table to that reason; tapping again clears it', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<WasteTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());
    expect(screen.getByText('Paneer')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /spoilage/i }));
    expect(screen.getByText('Milk')).toBeInTheDocument();
    expect(screen.queryByText('Paneer')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /spoilage/i }));
    expect(screen.getByText('Milk')).toBeInTheDocument();
    expect(screen.getByText('Paneer')).toBeInTheDocument();
  });

  it('(c) shows the empty message when there are no waste rows', async () => {
    mockGet.mockResolvedValueOnce({ data: { ...PAYLOAD, byReason: [], rows: [] } });
    render(<WasteTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);
    expect(await screen.findByText('No waste logged in this range.')).toBeInTheDocument();
  });

  it('(d) shows a server error in role="alert"', async () => {
    mockGet.mockRejectedValueOnce({ response: { data: { error: 'Report window too large' } } });
    render(<WasteTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Report window too large');
  });
  it('(M5) a slow earlier response landing last is ignored; only the latest range renders', async () => {
    let resolveSlow;
    const slow = new Promise((r) => { resolveSlow = r; });
    const OLD = { ...PAYLOAD, byReason: [{ reason: 'spoilage', entries: 1, value: 5 }],
      rows: [{ ingredientId: 'old', name: 'Stale Butter', unit: 'kg', reason: 'spoilage', quantity: 1, value: 5, entries: 1 }] };
    mockGet.mockImplementationOnce(() => slow).mockResolvedValueOnce({ data: PAYLOAD });

    const { rerender } = render(<WasteTab rid="rest-1" from="2026-08-01" to="2026-08-31" />);
    rerender(<WasteTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());

    resolveSlow({ data: OLD });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText('Stale Butter')).not.toBeInTheDocument();
    expect(screen.getByText('Milk')).toBeInTheDocument();
  });
});
