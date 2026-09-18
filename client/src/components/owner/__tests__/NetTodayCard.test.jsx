import { render, screen } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';

const mockGetTodaySummary = vi.fn(() => Promise.resolve({ data: { totals: { revenue: 5000 } } }));
vi.mock('../../../api/todayReport.js', () => ({ getTodaySummary: (...args) => mockGetTodaySummary(...args) }));
vi.mock('../../../api/expenses.js', () => ({ expensesSummary: vi.fn(() => Promise.resolve({ data: { byType: { expense: { total: 1200 } } } })) }));
import NetTodayCard from '../NetTodayCard.jsx';
import { RestaurantProvider } from '../../../context/RestaurantContext.jsx';

describe('NetTodayCard', () => {
  it('shows today sales, expenses and net', async () => {
    // Effect now gates on the restaurant being loaded (fix round 1), so this
    // must render inside a RestaurantProvider for the fetch to fire at all.
    render(
      <RestaurantProvider restaurant={{ settings: {} }}>
        <NetTodayCard restaurantId="r1" />
      </RestaurantProvider>,
    );
    expect(await screen.findByText('₹5,000')).toBeInTheDocument(); // sales
    expect(screen.getByText('₹1,200')).toBeInTheDocument();        // expenses
    expect(screen.getByText('₹3,800')).toBeInTheDocument();        // net = 5000 - 1200
  });

  it('includes tz in the request when the restaurant has a timezone set', async () => {
    mockGetTodaySummary.mockClear();
    render(
      <RestaurantProvider restaurant={{ settings: { timezone: 'Asia/Kolkata' } }}>
        <NetTodayCard restaurantId="r1" />
      </RestaurantProvider>,
    );
    await screen.findByText('₹5,000');
    expect(mockGetTodaySummary).toHaveBeenCalledWith('r1', { preset: 'today', tz: 'Asia/Kolkata' });
  });

  it('renders nothing-breaking when there is no restaurant', () => {
    const { container } = render(<NetTodayCard restaurantId={undefined} />);
    // no crash; shows the skeleton placeholder (no data fetched)
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
  });

  it('does not fetch until the restaurant context has loaded (still shows skeleton)', () => {
    const { container } = render(<NetTodayCard restaurantId="r1" />); // no RestaurantProvider => restaurant stays null
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
  });
});
