// client/src/pages/owner/spotmap/__tests__/pendingApprovalBar.test.jsx
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock axiosInstance ────────────────────────────────────────────────────────
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(),
    patch: vi.fn(),
  },
}));

// ── Mock api/orders.js helpers ────────────────────────────────────────────────
vi.mock('../../../../api/orders.js', () => ({
  approveOrder: vi.fn(),
  rejectOrder: vi.fn(),
}));

// ── Mock useSocket so tests don't need socket.io ──────────────────────────────
vi.mock('../../../../hooks/useSocket.js', () => ({
  useSocket: () => null,
}));

import axios from '../../../../api/axiosInstance.js';
import { approveOrder, rejectOrder } from '../../../../api/orders.js';
import PendingApprovalBar from '../PendingApprovalBar.jsx';

const RESTAURANT_ID = 'r1';

const pendingOrder = {
  _id: 'ord-1',
  orderNumber: 'ORD-1027',
  status: 'pending_approval',
  tableNumber: 3,
  tableLabel: 'Spot 3',
  items: [
    { quantity: 2, name: 'Cappuccino' },
    { quantity: 1, name: 'Croissant' },
  ],
  total: 520,
};

function renderBar(overrides = {}) {
  return render(
    <PendingApprovalBar
      restaurantId={RESTAURANT_ID}
      onChange={vi.fn()}
      {...overrides}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  axios.get.mockResolvedValue({ data: [pendingOrder] });
  approveOrder.mockResolvedValue({ order: { ...pendingOrder, status: 'received' } });
  rejectOrder.mockResolvedValue({ order: { ...pendingOrder, status: 'rejected' } });
});

describe('PendingApprovalBar', () => {
  it('renders nothing when there are zero pending orders', async () => {
    axios.get.mockResolvedValue({ data: [] });
    const { container } = renderBar();
    await act(async () => {});
    expect(container.firstChild).toBeNull();
  });

  it('renders the order number when a pending order exists', async () => {
    renderBar();
    await waitFor(() => expect(screen.getByText(/ORD-1027/)).toBeInTheDocument());
  });

  it('shows a count heading for pending orders', async () => {
    renderBar();
    await waitFor(() =>
      expect(screen.getByText(/1 order.*awaiting approval/i)).toBeInTheDocument()
    );
  });

  it('renders an Accept button for the pending order', async () => {
    renderBar();
    await waitFor(() => expect(screen.getByRole('button', { name: /accept/i })).toBeInTheDocument());
  });

  it('renders a Reject button for the pending order', async () => {
    renderBar();
    await waitFor(() => expect(screen.getByRole('button', { name: /reject/i })).toBeInTheDocument());
  });

  it('clicking Accept calls approveOrder with restaurantId and orderId', async () => {
    const onChange = vi.fn();
    renderBar({ onChange });
    await waitFor(() => screen.getByRole('button', { name: /accept/i }));

    // resolve after approve
    axios.get.mockResolvedValue({ data: [] });
    fireEvent.click(screen.getByRole('button', { name: /accept/i }));

    await waitFor(() =>
      expect(approveOrder).toHaveBeenCalledWith(RESTAURANT_ID, 'ord-1')
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('clicking Reject opens a reason input and then calls rejectOrder', async () => {
    const onChange = vi.fn();
    renderBar({ onChange });
    await waitFor(() => screen.getByRole('button', { name: /reject/i }));

    fireEvent.click(screen.getByRole('button', { name: /reject/i }));

    // Reason input should now be visible
    const reasonInput = await screen.findByPlaceholderText(/reason/i);
    expect(reasonInput).toBeInTheDocument();

    fireEvent.change(reasonInput, { target: { value: 'Out of stock' } });

    // resolve after reject
    axios.get.mockResolvedValue({ data: [] });
    const confirmBtn = screen.getByRole('button', { name: /confirm/i });
    fireEvent.click(confirmBtn);

    await waitFor(() =>
      expect(rejectOrder).toHaveBeenCalledWith(RESTAURANT_ID, 'ord-1', 'Out of stock')
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('handles a 409 Already processed gracefully (shows notice, refetches, no crash)', async () => {
    renderBar();
    await waitFor(() => screen.getByRole('button', { name: /accept/i }));

    const err409 = Object.assign(new Error('Already handled'), { response: { status: 409 } });
    approveOrder.mockRejectedValueOnce(err409);
    // Keep orders populated so the card stays mounted while flash is visible
    // (the bar un-renders when orders[] becomes empty)
    // The flash text is shown inside the card component after the 409 catch.
    fireEvent.click(screen.getByRole('button', { name: /accept/i }));

    await waitFor(() => expect(screen.getByText(/already handled/i)).toBeInTheDocument());
  });

  it('shows a plural heading for multiple pending orders', async () => {
    const second = { ...pendingOrder, _id: 'ord-2', orderNumber: 'ORD-1028' };
    axios.get.mockResolvedValue({ data: [pendingOrder, second] });
    renderBar();
    await waitFor(() =>
      expect(screen.getByText(/2 orders.*awaiting approval/i)).toBeInTheDocument()
    );
  });

  // 9 Teas #15: an app order placed without the phone's location is flagged so
  // staff check the table before approving (a photo of the QR works from anywhere).
  it('tags an order placed without a location "Location not shared"', async () => {
    axios.get.mockResolvedValue({ data: [{ ...pendingOrder, locationCheck: { verdict: 'no_location' } }] });
    renderBar();
    await waitFor(() => expect(screen.getByText('Location not shared')).toBeInTheDocument());
  });

  it('shows no tag when the location was checked and fine', async () => {
    axios.get.mockResolvedValue({ data: [{ ...pendingOrder, locationCheck: { verdict: 'ok', distanceMeters: 8 } }] });
    renderBar();
    await waitFor(() => expect(screen.getByText(/ORD-1027/)).toBeInTheDocument());
    expect(screen.queryByText('Location not shared')).toBeNull();
  });
});
