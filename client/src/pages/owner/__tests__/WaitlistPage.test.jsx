import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/waitlist.js', () => ({
  getWaitlist: vi.fn(),
  addWaitlistParty: vi.fn(),
  updateWaitlistEntry: vi.fn(),
  getSeatingSuggestions: vi.fn(),
  getSpots: vi.fn(),
}));

// Sibling owner-page tests mock the store the same way — real localStorage is
// empty here, so without it `restaurantId` is undefined and every call asserts
// against the wrong first argument.
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest1', role: 'owner' } }),
}));

import {
  getWaitlist,
  addWaitlistParty,
  updateWaitlistEntry,
  getSeatingSuggestions,
  getSpots,
} from '../../../api/waitlist.js';
import WaitlistPage from '../WaitlistPage.jsx';

const QUEUE = [
  { _id: 'w1', guestName: 'Aarti', partySize: 2, position: 1, estimatedWaitMinutes: 12, phone: '9876543210', createdAt: new Date().toISOString() },
  { _id: 'w2', guestName: 'Rohit', partySize: 4, position: 2, estimatedWaitMinutes: 25, createdAt: new Date().toISOString() },
];

const SPOTS = [
  { _id: 't1', tableNumber: '1', label: 'S1', capacity: 2, isOccupied: false },
  { _id: 't2', tableNumber: '2', label: 'S2', capacity: 4, isOccupied: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  getWaitlist.mockResolvedValue(QUEUE);
  getSpots.mockResolvedValue(SPOTS);
  getSeatingSuggestions.mockResolvedValue({ seatNow: [], overdue: [] });
  addWaitlistParty.mockResolvedValue({ _id: 'w3' });
  updateWaitlistEntry.mockResolvedValue({ _id: 'w1', status: 'seated' });
});

describe('WaitlistPage', () => {
  it('lists every waiting party with its size and wait', async () => {
    render(<WaitlistPage />);

    expect(await screen.findByText('Aarti')).toBeInTheDocument();
    expect(screen.getByText('Rohit')).toBeInTheDocument();
    expect(screen.getByText(/12 min/)).toBeInTheDocument();
    expect(screen.getByText(/25 min/)).toBeInTheDocument();
  });

  it('shows staff the exact minutes, never the guest-facing range', async () => {
    // The band ("15-20 min") is for the guest's phone. A host scheduling the
    // floor needs the real number.
    render(<WaitlistPage />);

    await screen.findByText('Aarti');
    expect(screen.queryByText(/10-15 min|15-20 min|20-30 min/)).not.toBeInTheDocument();
  });

  it('shows an empty state when nobody is waiting', async () => {
    getWaitlist.mockResolvedValue([]);
    render(<WaitlistPage />);

    expect(await screen.findByText(/nobody waiting/i)).toBeInTheDocument();
  });

  it('adds a party, including the phone number', async () => {
    const user = userEvent.setup();
    render(<WaitlistPage />);
    await screen.findByText('Aarti');

    await user.click(screen.getByRole('button', { name: /add party/i }));
    await user.type(screen.getByLabelText(/name/i), 'Meera');
    await user.type(screen.getByLabelText(/party size/i), '3');
    await user.type(screen.getByLabelText(/phone/i), '9998887776');
    await user.click(screen.getByRole('button', { name: /^add$/i }));

    await waitFor(() => {
      expect(addWaitlistParty).toHaveBeenCalledWith('rest1', {
        guestName: 'Meera',
        partySize: 3,
        phone: '9998887776',
      });
    });
  });

  it('cancels a party', async () => {
    const user = userEvent.setup();
    render(<WaitlistPage />);
    await screen.findByText('Aarti');

    const row = screen.getByText('Aarti').closest('li');
    await user.click(within(row).getByRole('button', { name: /cancel/i }));

    await waitFor(() => {
      expect(updateWaitlistEntry).toHaveBeenCalledWith('rest1', 'w1', { status: 'cancelled' });
    });
  });

  it('seats a party onto a chosen spot', async () => {
    const user = userEvent.setup();
    render(<WaitlistPage />);
    await screen.findByText('Aarti');

    const row = screen.getByText('Aarti').closest('li');
    await user.click(within(row).getByRole('button', { name: /seat/i }));
    await user.click(await screen.findByRole('button', { name: /S1/ }));

    await waitFor(() => {
      expect(updateWaitlistEntry).toHaveBeenCalledWith('rest1', 'w1', { status: 'seated', tableId: 't1' });
    });
  });

  it('offers only free spots when seating', async () => {
    const user = userEvent.setup();
    render(<WaitlistPage />);
    await screen.findByText('Aarti');

    const row = screen.getByText('Aarti').closest('li');
    await user.click(within(row).getByRole('button', { name: /seat/i }));

    await screen.findByRole('button', { name: /S1/ });
    // S2 is occupied — offering it would seat a party on top of another.
    expect(screen.queryByRole('button', { name: /S2/ })).not.toBeInTheDocument();
  });

  it('surfaces a seat-now suggestion above the queue', async () => {
    getSeatingSuggestions.mockResolvedValue({
      seatNow: [{ entry: { _id: 'w1', guestName: 'Aarti', partySize: 2 }, table: { _id: 't1', label: 'S1' } }],
      overdue: [],
    });
    render(<WaitlistPage />);

    expect(await screen.findByText(/seat now/i)).toBeInTheDocument();
  });

  it('flags a party past their quoted wait', async () => {
    getSeatingSuggestions.mockResolvedValue({
      seatNow: [],
      overdue: [{ entry: { _id: 'w2', guestName: 'Rohit', partySize: 4, waitMinutes: 25 }, quotedWaitMinutes: 15 }],
    });
    render(<WaitlistPage />);

    expect(await screen.findByText(/overdue/i)).toBeInTheDocument();
  });

  it('keeps working when suggestions fail', async () => {
    // The queue is the page's job; hints are a bonus. A 500 on the hint endpoint
    // must not blank the list a host is working from.
    getSeatingSuggestions.mockRejectedValue(new Error('boom'));
    render(<WaitlistPage />);

    expect(await screen.findByText('Aarti')).toBeInTheDocument();
  });

  it('reports a failure to load the queue', async () => {
    getWaitlist.mockRejectedValue(new Error('boom'));
    render(<WaitlistPage />);

    expect(await screen.findByText(/failed to load/i)).toBeInTheDocument();
  });
});
