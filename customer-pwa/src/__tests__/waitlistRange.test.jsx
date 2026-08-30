import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

/**
 * The guest sees an approximate turnaround, not a single hard number.
 *
 * The engine's estimate is an average, so "62 min" claims a precision we do not
 * have — and a guest seated at 71 minutes reads that as a broken promise. The
 * server now sends a band (`waitRange`) beside the raw figure; this page shows the
 * band. Staff keep the exact number on their own screen.
 */
vi.mock('@/api.js', () => ({
  getWaitlistView: vi.fn(),
  joinWaitlist: vi.fn(),
  getMyWaitlistEntry: vi.fn(),
  cancelWaitlistEntry: vi.fn(),
}));

vi.mock('@/orderSocket.js', () => ({
  subscribeWaitlistEntry: vi.fn(() => () => {}),
}));

import { getWaitlistView, getMyWaitlistEntry } from '@/api.js';
import WaitlistViewPage from '../pages/WaitlistViewPage.jsx';

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/w/rest1']}>
      <Routes>
        <Route path="/w/:restaurantId" element={<WaitlistViewPage />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  getWaitlistView.mockResolvedValue({
    restaurantName: 'Sip & Kush',
    entries: [
      { position: 1, guestName: 'Aarti', partySize: 2, estimatedWaitMinutes: 17, waitRange: { low: 15, high: 20, label: '15-20 min' } },
      { position: 2, guestName: 'Rohit', partySize: 4, estimatedWaitMinutes: 62, waitRange: { low: 55, high: 70, label: '55-70 min' } },
    ],
  });
});

describe('WaitlistViewPage — approximate turnaround', () => {
  it('shows the queue as ranges, not single numbers', async () => {
    renderPage();

    expect(await screen.findByText('15-20 min')).toBeInTheDocument();
    expect(screen.getByText('55-70 min')).toBeInTheDocument();
  });

  it('does not show the bare estimate it was built from', async () => {
    renderPage();

    await screen.findByText('15-20 min');
    expect(screen.queryByText(/~17 min/)).not.toBeInTheDocument();
    expect(screen.queryByText(/~62 min/)).not.toBeInTheDocument();
  });

  it('labels the guest’s own wait as an approximate turnaround', async () => {
    // Same key the page reads on mount — sessionStorage, `waitlist:<rid>`.
    sessionStorage.setItem('waitlist:rest1', JSON.stringify({ entryId: 'w1', viewToken: 'tok' }));
    getMyWaitlistEntry.mockResolvedValue({
      status: 'waiting',
      position: 4,
      estimatedWaitMinutes: 62,
      waitRange: { low: 55, high: 70, label: '55-70 min' },
      totalWaitingCount: 6,
    });

    renderPage();

    expect(await screen.findByText(/approximate turnaround/i)).toBeInTheDocument();
    expect(screen.getByText(/55-70 min/)).toBeInTheDocument();
  });

  it('falls back to the raw minutes when the server sends no range', async () => {
    // A PWA build can outlive a server rollback, and vice versa. Neither end may
    // render "undefined" at a guest.
    getWaitlistView.mockResolvedValue({
      restaurantName: 'Sip & Kush',
      entries: [{ position: 1, guestName: 'Aarti', partySize: 2, estimatedWaitMinutes: 17 }],
    });
    renderPage();

    expect(await screen.findByText(/17 min/)).toBeInTheDocument();
  });
});
