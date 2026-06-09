import { render, screen } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';

vi.mock('../../../api/todayReport.js', () => ({ getTodaySummary: vi.fn(() => Promise.resolve({ data: { totals: { revenue: 5000 } } })) }));
vi.mock('../../../api/expenses.js', () => ({ expensesSummary: vi.fn(() => Promise.resolve({ data: { byType: { expense: { total: 1200 } } } })) }));
import NetTodayCard from '../NetTodayCard.jsx';

describe('NetTodayCard', () => {
  it('shows today sales, expenses and net', async () => {
    render(<NetTodayCard restaurantId="r1" />);
    expect(await screen.findByText('₹5,000')).toBeInTheDocument(); // sales
    expect(screen.getByText('₹1,200')).toBeInTheDocument();        // expenses
    expect(screen.getByText('₹3,800')).toBeInTheDocument();        // net = 5000 - 1200
  });

  it('renders nothing-breaking when there is no restaurant', () => {
    const { container } = render(<NetTodayCard restaurantId={undefined} />);
    // no crash; shows the skeleton placeholder (no data fetched)
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
  });
});
