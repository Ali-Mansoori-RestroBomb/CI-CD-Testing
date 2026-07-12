import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../api/group.js', () => ({
  getGroupLeaderboard: vi.fn(),
}));

import { getGroupLeaderboard } from '../../../api/group.js';
import LeaderboardTab from './LeaderboardTab.jsx';

const salesPayload = {
  range: { from: '2026-07-12', to: '2026-07-12' },
  metric: 'sales',
  branches: [
    { restaurantId: 'r1', name: 'Bandra', access: 'full', sales: 50000, orders: 100, aov: 500, growthPct: 12, live: true },
    { restaurantId: 'r2', name: 'Powai', access: 'view', sales: 20000, orders: 60, aov: 333, growthPct: -5, live: true },
  ],
  best: 'r1',
  worst: 'r2',
};

const ordersPayload = {
  ...salesPayload,
  metric: 'orders',
};

describe('LeaderboardTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupLeaderboard.mockImplementation((metric) => {
      if (metric === 'orders') return Promise.resolve(ordersPayload);
      return Promise.resolve(salesPayload);
    });
  });

  it('renders branches ranked with a Top badge on the best branch', async () => {
    render(<LeaderboardTab range={{ from: '2026-07-12', to: '2026-07-12' }} />);
    await screen.findByText('Bandra');

    const rows = screen.getAllByTestId('leaderboard-row');
    expect(rows[0]).toHaveTextContent('Bandra');
    expect(rows[1]).toHaveTextContent('Powai');
    expect(screen.getByText('Top')).toBeInTheDocument();
  });

  it('refetches with metric "orders" when the Orders button is clicked', async () => {
    render(<LeaderboardTab range={{ from: '2026-07-12', to: '2026-07-12' }} />);
    await screen.findByText('Bandra');

    fireEvent.click(screen.getByRole('button', { name: /Orders/i }));

    await waitFor(() => {
      expect(getGroupLeaderboard).toHaveBeenCalledWith('orders', '2026-07-12', '2026-07-12');
    });
  });
});
