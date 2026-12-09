// Floating bottom tab bar on the full-screen POS (/pos): Expenses, Dashboard,
// Fast POS and (flag-gated) Pickup board — each tab renders the same component
// as its dashboard page. Choice persists per device via localStorage.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const restaurantRef = { current: null };
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn((url) => Promise.resolve({ data: url === '/restaurants/me' ? restaurantRef.current : {} })) },
}));
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../SpotMapPage.jsx', () => ({ default: () => <div data-testid="spot-map" /> }));
vi.mock('../../../kitchen/KitchenDisplay.jsx', () => ({ default: () => <div data-testid="pickup-board" /> }));
vi.mock('../../expenses/ExpensesPage.jsx', () => ({ default: () => <div data-testid="expenses-page" /> }));
vi.mock('../../Dashboard.jsx', () => ({ default: () => <div data-testid="dashboard-page" /> }));
vi.mock('../../OrdersPage.jsx', () => ({ default: () => <div data-testid="orders-page" /> }));
vi.mock('../../../../components/CashDrawerReminderModal.jsx', () => ({ default: () => null }));
vi.mock('../../../../hooks/useWakeLock.js', () => ({ useWakeLock: () => {} }));

import FullScreenPos from '../FullScreenPos.jsx';

const renderPos = () => render(<MemoryRouter><FullScreenPos /></MemoryRouter>);

beforeEach(() => {
  localStorage.clear();
  restaurantRef.current = { _id: 'r1', name: 'Nine Teas', settings: {}, plan: { isActive: true }, flags: { pickupBoard: true } };
});

describe('FullScreenPos bottom tab bar', () => {
  it('renders all four tabs (flag on) and defaults to Fast POS', async () => {
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    expect(screen.getByRole('navigation', { name: /pos views/i })).toBeInTheDocument();
    for (const label of ['Expenses', 'Dashboard', 'Orders', 'Fast POS', 'Pickup board']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
  });

  it('Orders tab renders the real Orders page', async () => {
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Orders' }));
    await waitFor(() => expect(screen.getByTestId('orders-page')).toBeInTheDocument());
    expect(screen.queryByTestId('spot-map')).not.toBeInTheDocument();
    expect(localStorage.getItem('rb_pos_view')).toBe('orders');
  });

  it('hides the Pickup board tab when the flag is off (stale board preference falls back to POS)', async () => {
    restaurantRef.current = { ...restaurantRef.current, flags: {} };
    localStorage.setItem('rb_pos_view', 'board');
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Pickup board' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fast POS' })).toBeInTheDocument();
  });

  it('switches views: board → expenses → dashboard → back to POS', async () => {
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Pickup board' }));
    await waitFor(() => expect(screen.getByTestId('pickup-board')).toBeInTheDocument());
    expect(screen.queryByTestId('spot-map')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));
    await waitFor(() => expect(screen.getByTestId('expenses-page')).toBeInTheDocument());
    expect(screen.queryByTestId('pickup-board')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dashboard' }));
    await waitFor(() => expect(screen.getByTestId('dashboard-page')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Fast POS' }));
    expect(screen.getByTestId('spot-map')).toBeInTheDocument();
  });

  it('persists the chosen tab in localStorage', async () => {
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));
    expect(localStorage.getItem('rb_pos_view')).toBe('expenses');
  });

  it('restores a stored view on mount (dashboard)', async () => {
    localStorage.setItem('rb_pos_view', 'dashboard');
    renderPos();
    await waitFor(() => expect(screen.getByTestId('dashboard-page')).toBeInTheDocument());
    expect(screen.queryByTestId('spot-map')).not.toBeInTheDocument();
  });
});

describe('FullScreenPos — Flash POS always gets the pickup board', () => {
  it('offers the Pickup board in Flash mode even without the flag', async () => {
    restaurantRef.current = {
      _id: 'r1', name: 'Flash Cafe', plan: { isActive: true },
      flags: { pickupBoard: false },
      settings: { fastOrderMode: 'takeaway' },
    };
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Pickup board' })).toBeInTheDocument();
  });

  it('still hides it for a table-mode store without the flag', async () => {
    restaurantRef.current = {
      _id: 'r1', name: 'Table Cafe', plan: { isActive: true },
      flags: { pickupBoard: false },
      settings: { fastOrderMode: 'dine_in' },
    };
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Pickup board' })).toBeNull();
  });

  it('hides the pickup board tab for a printed-tickets outlet, even in Flash mode', async () => {
    // Flash mode force-enables the tab and the flag is on too — the setting has to
    // beat both, or an outlet with no board still gets offered one.
    restaurantRef.current = {
      _id: 'r1', name: 'Ticket Cafe', plan: { isActive: true },
      flags: { pickupBoard: true },
      settings: { fastOrderMode: 'takeaway', kitchen: { mode: 'kot_only' } },
    };
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Fast POS' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pickup board' })).toBeNull();
  });
});
