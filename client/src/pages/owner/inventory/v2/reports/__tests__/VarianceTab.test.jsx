/**
 * VarianceTab — spec R2 (theoretical vs actual usage over submitted daily
 * registers), banded 3%/5% (server/src/services/v2/variance.js).
 *
 * Assertions (brief Step 1):
 *   (a) fetches the v2 variance report with the range; rows show
 *       "Should have used", "Actually used", "Variance", "%", "₹",
 *       "Days counted" columns.
 *   (b) band chips read "Normal" (green), "Investigate" (amber), "Problem"
 *       (red) — text, not colour alone; variancePercent: null shows "—" in
 *       the % cell.
 *   (c) summary line from totals: "2 problems · 1 to investigate · 5 normal",
 *       and the total ₹ variance.
 *   (d) registers: 0 shows "No daily registers were submitted in this
 *       range."; when useRestaurant() returns flags.dailyRegisterV2 !== true
 *       it shows the register-off message and does not fetch.
 *   (e) error → role="alert".
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const mockGet = vi.fn();
let restaurantFlags = { dailyRegisterV2: true };

vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'rest-1', flags: restaurantFlags }),
}));

import VarianceTab from '../VarianceTab.jsx';

const ROWS = [
  {
    ingredientId: 'i1', name: 'Milk', unit: 'litre', days: 5,
    theoretical: 10, actualUsage: 10.6, variance: 0.6, variancePercent: 6, band: 'red',
    varianceValue: 30, amberDays: 0, redDays: 2,
  },
  {
    ingredientId: 'i2', name: 'Sugar', unit: 'kg', days: 3,
    theoretical: 0, actualUsage: 0, variance: 0, variancePercent: null, band: 'green',
    varianceValue: 0, amberDays: 0, redDays: 0,
  },
];

const PAYLOAD = {
  from: '2026-09-01', to: '2026-09-25',
  registers: 8,
  rows: ROWS,
  totals: { varianceValue: 30, red: 2, amber: 1, green: 5 },
};

beforeEach(() => {
  vi.clearAllMocks();
  restaurantFlags = { dailyRegisterV2: true };
});

describe('VarianceTab', () => {
  it('(a) fetches the variance report with the range; rows show the frozen columns', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<VarianceTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);

    await waitFor(() => expect(mockGet).toHaveBeenCalledWith(
      '/restaurants/rest-1/inventory/v2/reports/variance',
      { params: { from: '2026-09-01', to: '2026-09-25' } },
    ));

    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());
    for (const label of ['Should have used', 'Actually used', 'Variance', '%', '₹', 'Days counted']) {
      expect(screen.getByRole('columnheader', { name: label })).toBeInTheDocument();
    }
  });

  it('(b) band chips read text, not colour alone; null variancePercent shows —', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<VarianceTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());

    expect(screen.getByText('Problem')).toBeInTheDocument();
    expect(screen.getByText('Normal')).toBeInTheDocument();

    const sugarRow = screen.getByText('Sugar').closest('tr');
    expect(sugarRow).toHaveTextContent('—');
  });

  it('(c) shows the totals summary line and total ₹ variance', async () => {
    mockGet.mockResolvedValue({ data: PAYLOAD });
    render(<VarianceTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());

    const summary = screen.getByText('2 problems · 1 to investigate · 5 normal');
    expect(summary).toBeInTheDocument();
    expect(summary.closest('p')).toHaveTextContent('₹30.00');
  });

  it('(d) registers: 0 shows the no-registers message', async () => {
    mockGet.mockResolvedValue({ data: { ...PAYLOAD, rows: [], registers: 0 } });
    render(<VarianceTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);
    expect(await screen.findByText('No daily registers were submitted in this range.')).toBeInTheDocument();
  });

  it('(d) shows the register-off message and does not fetch when dailyRegisterV2 is off', async () => {
    restaurantFlags = { dailyRegisterV2: false };
    render(<VarianceTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);

    expect(await screen.findByText(
      'The daily register is off for this outlet, so there are no counts to compare.',
    )).toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('(e) shows a server error in role="alert"', async () => {
    mockGet.mockRejectedValueOnce({ response: { data: { error: 'Report window too large' } } });
    render(<VarianceTab rid="rest-1" from="2026-09-01" to="2026-09-25" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Report window too large');
  });
});
