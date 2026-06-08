import { render, screen, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../api/todayReport.js', () => ({ getTodaySummary: vi.fn() }));
import { getTodaySummary } from '../../../api/todayReport.js';
import TodayReportCard from '../TodayReportCard.jsx';

function payload(meta) {
  return {
    data: {
      date: meta.from, timezone: 'Asia/Kolkata', segment: 'restro', roleView: 'owner',
      totals: { orders: 0, revenue: 0, aov: 0, cancelled: 0, cancelledAmount: 0, coversEstimate: 0 },
      pipeline: { received: 0, preparing: 0, ready: 0 },
      byChannel: { dine_in: { orders: 0, revenue: 0 }, delivery: { orders: 0, revenue: 0 }, counter: { orders: 0, revenue: 0 }, room: { orders: 0, revenue: 0 } },
      byPayment: { cash: { orders: 0, revenue: 0 }, upi: { orders: 0, revenue: 0 }, card: { orders: 0, revenue: 0 }, online: { orders: 0, revenue: 0 }, unpaid: { orders: 0, revenue: 0 } },
      byTimeSlot: { breakfast: 0, lunch: 0, dinner: 0, late_night: 0 },
      hourly: [], topItems: [], deliveryAvgMinutes: null,
      meta,
    },
  };
}
const TODAY_META = { mode: 'day', preset: 'today', from: '2026-06-08', to: '2026-06-08', days: 1, label: 'Today', isLive: true, today: '2026-06-08' };
const PAST_META = { mode: 'day', preset: 'yesterday', from: '2026-06-07', to: '2026-06-07', days: 1, label: 'Yesterday', isLive: false, today: '2026-06-08' };

describe('TodayReportCard', () => {
  beforeEach(() => { getTodaySummary.mockReset(); });

  it('shows the live header for today', async () => {
    getTodaySummary.mockResolvedValue(payload(TODAY_META));
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    expect(await screen.findByText("Today's report")).toBeInTheDocument();
    expect(screen.getByText(/refreshes every 30s/)).toBeInTheDocument();
  });

  it('shows "{label} report" + "Showing {label}" for a past window', async () => {
    getTodaySummary.mockResolvedValue(payload(PAST_META));
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    expect(await screen.findByText('Yesterday report')).toBeInTheDocument();
    expect(screen.getByText('Showing Yesterday')).toBeInTheDocument();
  });

  it('shows "No orders on {label}." for an empty past window', async () => {
    getTodaySummary.mockResolvedValue(payload(PAST_META));
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    expect(await screen.findByText('No orders on Yesterday.')).toBeInTheDocument();
  });

  it('does not poll for a past window', async () => {
    getTodaySummary.mockResolvedValue(payload(PAST_META));
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    await screen.findByText('Yesterday report'); // initial fetch resolved + rendered
    vi.useFakeTimers();
    await act(async () => { vi.advanceTimersByTime(90_000); });
    vi.useRealTimers();
    expect(getTodaySummary).toHaveBeenCalledTimes(1);
  });
});
