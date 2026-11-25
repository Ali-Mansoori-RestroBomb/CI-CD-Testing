// A Seated tile (QR scanned, nothing ordered) gets "Clear table" instead of the
// settle path; bill_due / bill_printed keep "Bill done" and must never offer it.
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useNavigate: () => vi.fn(), useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', flags: {}, settings: {}, paymentConfig: {} }),
}));
vi.mock('../../../hooks/useSocket.js', () => ({
  useSocket: () => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn() }),
}));
const { getMock, clearMock } = vi.hoisted(() => ({ getMock: vi.fn(), clearMock: vi.fn() }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => getMock(...a), post: vi.fn(), patch: vi.fn() },
}));
vi.mock('../../../api/spotmap.js', () => ({
  clearTableSession: (...a) => clearMock(...a),
}));

import TableMapPage from '../TableMapPage.jsx';

function load(status) {
  getMock.mockImplementation((url) => {
    if (url.includes('/orders/active-by-table')) {
      return Promise.resolve({ data: { tables: [{
        tableId: 't1', tableNumber: 1, label: 'T1', status, hasOpenSession: true,
        sessionPaymentStatus: 'unpaid', billRequested: false, orderingEnabled: true,
      }] } });
    }
    return Promise.resolve({ data: [] });
  });
}

describe('TableMapPage - Clear table', () => {
  beforeEach(() => { getMock.mockReset(); clearMock.mockReset(); clearMock.mockResolvedValue({}); });
  afterEach(() => vi.restoreAllMocks());

  it('renders on a seated tile', async () => {
    load('seated');
    render(<TableMapPage />);
    expect(await screen.findByRole('button', { name: 'Clear table' })).toBeTruthy();
  });

  for (const status of ['bill_due', 'bill_printed']) {
    it(`does not render on ${status}, which keeps Bill done`, async () => {
      load(status);
      render(<TableMapPage />);
      expect(await screen.findByRole('button', { name: 'Bill done' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Clear table' })).toBeNull();
    });
  }

  it('calls clearTableSession when the confirmation is accepted', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    load('seated');
    render(<TableMapPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear table' }));
    await waitFor(() => expect(clearMock).toHaveBeenCalledWith('r1', 't1'));
  });

  it('does not call it when the confirmation is dismissed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    load('seated');
    render(<TableMapPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear table' }));
    expect(clearMock).not.toHaveBeenCalled();
  });
});
