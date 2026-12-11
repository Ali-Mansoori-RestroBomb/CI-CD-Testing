import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

/**
 * BUG-016 (bug tracker): "Inventory's Stock Report Future date issue" —
 * "Selecting future date/Month/Year for displaying stocks report should be
 * display some messages OR need to lock the calendar. Actual: Selecting
 * future date/Month/Year, and displaying current stock report."
 *
 * A native <input type="date"> does not reliably block a manually-typed
 * future value across every browser, so the fix is two-pronged: a `max`
 * bound on the picker itself (locks the calendar where the browser honours
 * it), plus a client-side check (isFuturePeriod) that refuses to fetch/show
 * a report for a future date and says so, since that is the one thing that
 * has to hold everywhere regardless of picker quirks.
 */
const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: mockGet, post: vi.fn(), patch: vi.fn() },
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'rest-abc', name: 'Test Kitchen', flags: {} }),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }) => <a href={to}>{children}</a>,
}));

if (typeof URL.createObjectURL === 'undefined') {
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
}

import InventoryReports, { isFuturePeriod } from '../InventoryReports.jsx';

describe('isFuturePeriod', () => {
  it('a daily date after today is future', () => {
    expect(isFuturePeriod('daily', '2099-01-01', '2026-06-08')).toBe(true);
  });
  it("today itself is not future", () => {
    expect(isFuturePeriod('daily', '2026-06-08', '2026-06-08')).toBe(false);
  });
  it('a past date is not future', () => {
    expect(isFuturePeriod('daily', '2020-01-01', '2026-06-08')).toBe(false);
  });
  it('a month after the current month is future', () => {
    expect(isFuturePeriod('monthly', '2099-01', '2026-06-08')).toBe(true);
  });
  it('the current month is not future', () => {
    expect(isFuturePeriod('monthly', '2026-06', '2026-06-08')).toBe(false);
  });
  it('a year after the current year is future', () => {
    expect(isFuturePeriod('yearly', '2099', '2026-06-08')).toBe(true);
  });
  it('the current year is not future', () => {
    expect(isFuturePeriod('yearly', '2026', '2026-06-08')).toBe(false);
  });
});

describe('InventoryReports — future date is locked, not silently shown', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockGet.mockResolvedValue({
      data: {
        rows: [{ name: 'Tomato', unit: 'kg', opening: 1, purchased: 0, produced: 0, received: 0, consumed: 0, wasted: 0, adjusted: 0, closing: 1, currentStock: 1, variance: 0 }],
        totals: { received: 0, consumed: 0, wasted: 0 },
        timezone: 'Asia/Kolkata',
      },
    });
  });

  it('the date input is capped at today, so the native picker cannot go further', async () => {
    const { container } = render(<InventoryReports />);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    const dateInput = container.querySelector('input[type="date"]');
    expect(dateInput.max).toBeTruthy();
    expect(new Date(dateInput.max).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  // Exercised via the Yearly period's <input type="number"> rather than the
  // day/month picker: a `max` on `type="date"`/`type="month"` is enforced
  // strictly enough in this test environment that a value beyond it never
  // reaches React's onChange at all (jsdom resets it to "" instead) — which
  // is stronger than at least some real browsers, where a manually TYPED
  // out-of-range date is still delivered to onChange and only flagged
  // `:invalid`. A number input's `max` is never enforced by the DOM itself
  // at all, in jsdom or any browser, so it reliably exercises the real guard:
  // fetchReport's own isFuturePeriod check, not the `max` attribute.
  it('typing a future year shows a locked message and does not fetch it', async () => {
    render(<InventoryReports />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText(/period/i), { target: { value: 'yearly' } });
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2)); // switching period re-fetches for this year

    fireEvent.change(screen.getByLabelText(/year/i), { target: { value: '2099' } });

    await waitFor(() => expect(screen.getByText(/hasn't happened yet/i)).toBeInTheDocument());
    // still exactly 2 — the future year must not trigger a third fetch
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('going back to a valid year clears the message and fetches again', async () => {
    render(<InventoryReports />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText(/period/i), { target: { value: 'yearly' } });
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));

    fireEvent.change(screen.getByLabelText(/year/i), { target: { value: '2099' } });
    await waitFor(() => expect(screen.getByText(/hasn't happened yet/i)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/year/i), { target: { value: '2024' } });
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(3));
    expect(screen.queryByText(/hasn't happened yet/i)).not.toBeInTheDocument();
  });
});
