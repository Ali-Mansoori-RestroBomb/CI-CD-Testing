// POS ⇄ Pickup-board switch on the full-screen POS (/pos):
// flag-gated per store (flags.pickupBoard); toggling swaps SpotMapPage for the
// TokenDisplay board and back; choice persists in localStorage.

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
vi.mock('../../../../components/TokenDisplay.jsx', () => ({ default: () => <div data-testid="pickup-board" /> }));
vi.mock('../../../../components/CashDrawerReminderModal.jsx', () => ({ default: () => null }));
vi.mock('../../../../hooks/useWakeLock.js', () => ({ useWakeLock: () => {} }));

import FullScreenPos from '../FullScreenPos.jsx';

const renderPos = () => render(<MemoryRouter><FullScreenPos /></MemoryRouter>);

beforeEach(() => {
  localStorage.clear();
  restaurantRef.current = { _id: 'r1', name: 'Nine Teas', settings: {}, plan: { isActive: true }, flags: { pickupBoard: true } };
});

describe('FullScreenPos pickup-board switch', () => {
  it('flag on: shows the switch and toggles POS → board → POS', async () => {
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    const toBoard = screen.getByRole('button', { name: /switch to pickup board/i });
    fireEvent.click(toBoard);
    expect(screen.getByTestId('pickup-board')).toBeInTheDocument();
    expect(screen.queryByTestId('spot-map')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /switch to pos/i }));
    expect(screen.getByTestId('spot-map')).toBeInTheDocument();
  });

  it('persists the choice in localStorage and restores it', async () => {
    localStorage.setItem('rb_pos_view', 'board');
    renderPos();
    await waitFor(() => expect(screen.getByTestId('pickup-board')).toBeInTheDocument());
    expect(screen.queryByTestId('spot-map')).not.toBeInTheDocument();
  });

  it('flag off: no switch, always the POS (even with a stale board preference)', async () => {
    restaurantRef.current = { ...restaurantRef.current, flags: {} };
    localStorage.setItem('rb_pos_view', 'board');
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /pickup board/i })).not.toBeInTheDocument();
  });
});
