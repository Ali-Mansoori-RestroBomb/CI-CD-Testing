import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import GroupMarketing from '../GroupMarketing.jsx';

// Wrapped in a router, matching how the page is really mounted. The first
// version of this file rendered it bare, so useNavigate() would throw — which
// pushed the implementation into window.location.assign() and a full page
// reload, dropping the SPA shell. The test harness should not be the reason a
// screen navigates differently from every other screen in the console.
const renderPage = () => render(<MemoryRouter><GroupMarketing /></MemoryRouter>);

vi.mock('../../../api/group.js', () => ({
  getChainReviews: vi.fn(() => Promise.resolve({ total: 2, reviews: [
    { _id: '1', name: 'Asha', branchName: 'Andheri', createdAt: '2026-08-10T09:00:00Z' },
    { _id: '2', name: 'Vik', branchName: 'Bandra', createdAt: '2026-08-09T09:00:00Z' },
  ] })),
  getChainLeads: vi.fn(() => Promise.resolve({ total: 0, leads: [] })),
  getChainMarketingStats: vi.fn(() => Promise.resolve({
    reviews: { total: 2, byBranch: [
      { restaurantId: 'a', name: 'Andheri', count: 2 },
      { restaurantId: 'b', name: 'Bandra', count: 0 },
    ] },
    scans: { total: 5, byBranch: [] },
  })),
  getBranchMarketingStatus: vi.fn(() => Promise.resolve({ branches: [
    { restaurantId: 'a', name: 'Andheri', googleConnected: true, kitConfigured: true, access: 'full' },
    { restaurantId: 'b', name: 'Bandra', googleConnected: false, kitConfigured: true, access: 'full' },
  ] })),
}));

describe('GroupMarketing', () => {
  beforeEach(() => vi.clearAllMocks());

  test('shows every branch\'s reviews in one feed, each tagged with its branch', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Asha')).toBeInTheDocument());
    expect(screen.getByText('Vik')).toBeInTheDocument();
    expect(screen.getAllByText(/Andheri/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Bandra/).length).toBeGreaterThan(0);
  });

  test('a branch with no Google connection is named as NOT CONNECTED', async () => {
    // The point of the status board: a branch that is not linked shows zero
    // reviews, which is indistinguishable from a branch nobody reviewed. The
    // owner must be able to tell those apart.
    renderPage();
    await waitFor(() => expect(screen.getByText(/not connected/i)).toBeInTheDocument());
  });
});
