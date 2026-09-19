// The chrome-free /pos screen (outside OwnerLayout) carries the failed-print
// banner too — it is where a cashier actually stands when the kitchen printer
// stops. Off by default: no request while the flag is off.
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const restaurantRef = { current: null };
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url === '/restaurants/me') return Promise.resolve({ data: restaurantRef.current });
      if (url === '/restaurants/r1/print-jobs/unresolved') {
        return Promise.resolve({ data: { jobs: [{ jobId: 'j1', printerKey: 'kot-kitchen', type: 'kot', label: 'KOT 1', error: 'LAN printer connection timeout', status: 'failed', reason: 'failed', createdAt: '2026-09-19T01:32:00.000Z' }] } });
      }
      return Promise.resolve({ data: {} });
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../SpotMapPage.jsx', () => ({ default: () => <div data-testid="spot-map" /> }));
vi.mock('../../../kitchen/KitchenDisplay.jsx', () => ({ default: () => <div data-testid="pickup-board" /> }));
vi.mock('../../expenses/ExpensesPage.jsx', () => ({ default: () => <div data-testid="expenses-page" /> }));
vi.mock('../../Dashboard.jsx', () => ({ default: () => <div data-testid="dashboard-page" /> }));
vi.mock('../../OrdersPage.jsx', () => ({ default: () => <div data-testid="orders-page" /> }));
vi.mock('../../../../components/CashDrawerReminderModal.jsx', () => ({ default: () => null }));
vi.mock('../../../../hooks/useWakeLock.js', () => ({ useWakeLock: () => {} }));

import axios from '../../../../api/axiosInstance.js';
import FullScreenPos from '../FullScreenPos.jsx';

const renderPos = () => render(<MemoryRouter><FullScreenPos /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe('FullScreenPos failed-print banner', () => {
  it('shows the banner over the POS when the flag is on', async () => {
    restaurantRef.current = { _id: 'r1', name: 'Jalaram', settings: {}, plan: { isActive: true }, flags: { printFailureAlerts: true } };
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('Kitchen printer (kot-kitchen)')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Reprint 1' })).toBeInTheDocument();
  });

  it('asks for nothing and shows nothing when the flag is off', async () => {
    restaurantRef.current = { _id: 'r1', name: 'Jalaram', settings: {}, plan: { isActive: true }, flags: {} };
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 50));
    expect(axios.get).not.toHaveBeenCalledWith('/restaurants/r1/print-jobs/unresolved');
    expect(screen.queryByTestId('print-failure-banner')).not.toBeInTheDocument();
  });
});
