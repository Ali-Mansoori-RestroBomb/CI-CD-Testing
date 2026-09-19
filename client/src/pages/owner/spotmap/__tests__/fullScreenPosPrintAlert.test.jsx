// The chrome-free /pos screen (outside OwnerLayout) carries the failed-print
// banner too — it is where a cashier actually stands when the kitchen printer
// stops. Off by default: no request while the flag is off.
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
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

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
    // A compact pill first; the bars appear on tap.
    const pill = await screen.findByRole('button', { name: /Printer problem/ });
    fireEvent.click(pill);
    await waitFor(() => expect(screen.getByText('Kitchen printer (kot-kitchen)')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Reprint 1' })).toBeInTheDocument();
  });

  // The POS root is `fixed inset-0` — one stacking context — and none of the
  // SpotMap sheets portal out of it. So the pill must sit BELOW every sheet
  // and modal, or it covers a settle sheet's title and close button for the
  // whole outage.
  it('sits below every SpotMap sheet and modal', async () => {
    restaurantRef.current = { _id: 'r1', name: 'Jalaram', settings: {}, plan: { isActive: true }, flags: { printFailureAlerts: true } };
    renderPos();
    const pill = await screen.findByRole('button', { name: /Printer problem/ });
    const wrap = pill.closest('[data-testid="print-failure-banner"]');
    const zOf = (cls) => {
      const m = /(?:^|\s)z-(?:\[(\d+)\]|(\d+))(?:\s|$)/.exec(cls);
      return m ? Number(m[1] || m[2]) : null;
    };
    const bannerZ = zOf(wrap.className);
    expect(bannerZ).not.toBeNull();

    const dir = resolve(__dirname, '..');
    const overlays = ['SettleSheet.jsx', 'ItemPickerSheet.jsx', 'RunningOrderSheet.jsx', 'ParkedTray.jsx', 'SpotMapPage.jsx', 'OrderScreen.jsx'];
    let lowest = Infinity;
    for (const f of overlays) {
      const src = readFileSync(resolve(dir, f), 'utf8');
      for (const m of src.matchAll(/fixed inset-0[^"'`]*?\bz-(?:\[(\d+)\]|(\d+))/g)) {
        lowest = Math.min(lowest, Number(m[1] || m[2]));
      }
    }
    expect(lowest).toBeGreaterThanOrEqual(40);
    expect(bannerZ).toBeLessThan(lowest);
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
