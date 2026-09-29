/**
 * Closing and reopening the register.
 *
 * Assertions:
 *   1. Submit is blocked until everything due is counted, and says why
 *   2. Submit posts and reloads — proven by the reload actually landing on
 *      screen (a second, changed GET response), not just by the POST firing.
 *      A `close()` that posts but never calls `load()` again would still
 *      satisfy "the POST fired with the right URL"; it would not satisfy this.
 *   3. A server refusal (missing reason) is surfaced, and the register
 *      genuinely stays open — Submit is still there afterward, not Reopen.
 *      Checking only that the alert text appears doesn't rule out a buggy
 *      handler that shows the error but also flips local state to submitted.
 *   4. A submitted register shows Reopen instead of Submit
 *   5. Reopen shows only for an owner
 *   6. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...a) => mockGet(...a),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...a) => mockPost(...a),
  },
}));

let mockRestaurant = { _id: 'rest-1', flags: { inventoryV2: true, dailyRegisterV2: true }, role: 'owner' };
vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

const mockUser = { role: 'owner' };
vi.mock('../../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: mockUser }),
}));

import DailyRegisterV2 from '../DailyRegisterV2.jsx';

const row = (over = {}) => ({
  ingredientId: 'i1', name: 'Paneer', unit: 'kg', location: 'walk-in',
  opening: 12, purchases: 0, theoretical: 7.5, expected: 4.5,
  counted: null, variance: null, variancePercent: null, band: null,
  varianceReason: null, varianceNote: null, ...over,
});

const payload = (over = {}) => ({
  date: '2026-08-11', status: 'draft',
  rows: [row()], locations: ['walk-in'],
  summary: { due: 1, total: 187, counted: 0, amber: 0, red: 0 },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockUser.role = 'owner';
  mockGet.mockResolvedValue({ data: payload() });
  mockPost.mockResolvedValue({ data: { ok: true } });
});

/** The screen renders a <Link> for "see all", so it needs a router in scope. */
const renderScreen = () => render(<MemoryRouter><DailyRegisterV2 /></MemoryRouter>);

describe('closing the register', () => {
  it('will not submit while something is still to count, and says so', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /close the day/i })).toBeDisabled();
    // The bar names the BLOCKER, not the progress — progress has its own bar at
    // the top of the screen, and saying "0 of 1" in both places told the
    // operator how far along they were twice and what to do about it never.
    expect(screen.getByTestId('submit-hint')).toHaveTextContent('1 still to count');
  });

  it('submits once everything is counted, and reloads the now-submitted register', async () => {
    const counted = payload({
      rows: [row({ counted: 4.5, variance: 0, variancePercent: 0, band: 'green' })],
      summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
    });
    // First GET (initial load) returns the fully-counted draft; second GET
    // (the reload `close()` triggers after a successful POST) returns the
    // now-submitted register. If the implementation never re-fetches, the
    // mock queue is never drained past the first entry and the screen keeps
    // showing Submit instead of Reopen — that's what this test would catch.
    mockGet
      .mockResolvedValueOnce({ data: counted })
      .mockResolvedValueOnce({ data: { ...counted, status: 'submitted' } });

    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /close the day/i })).toBeEnabled());

    // The screen derives its working date from the browser's own clock
    // (`todayKey()` in DailyRegisterV2.jsx), not from `payload.date` — so the
    // date segment in the GET it fired on mount is the one it will also post
    // to. Deriving the expected submit URL from that first GET, rather than
    // hardcoding a calendar date, keeps this assertion true on every day the
    // suite runs instead of only the one day a hardcoded literal would name.
    const initialGetUrl = mockGet.mock.calls[0][0];

    fireEvent.click(screen.getByRole('button', { name: /close the day/i }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][0]).toBe(`${initialGetUrl}/submit`);

    // Proves the reload actually happened and its result reached the screen.
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: /reopen/i })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /close the day/i })).not.toBeInTheDocument();
  });

  it('refuses to close while an AMBER row is unexplained — the server gate, mirrored', async () => {
    // requiresReason() in server/src/services/v2/variance.js is amber OR red, and
    // submitRegister refuses on it. The bar used to enable Close on
    // count-completeness alone and count only `summary.red`, so an unexplained
    // amber row produced a live button and a 400 after the walk was over.
    mockGet.mockResolvedValue({
      data: payload({
        rows: [row({ counted: 4.3, variance: 0.2, variancePercent: 4.4, band: 'amber' })],
        summary: { due: 1, total: 187, counted: 1, amber: 1, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /close the day/i })).toBeDisabled();
    expect(screen.getByTestId('submit-hint')).toHaveTextContent('1 row needs a reason');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('surfaces a server refusal and leaves the register genuinely open', async () => {
    mockGet.mockResolvedValue({
      data: payload({
        rows: [row({
          counted: 4, variance: 0.5, variancePercent: 6.7, band: 'red', varianceReason: 'wastage',
        })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 1 },
      }),
    });
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'Someone else reopened this register' } } });

    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /close the day/i })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /close the day/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Someone else reopened this register'));
    // The register itself must still be open — Submit still offered, not
    // silently swapped for Reopen by a handler that updates local state
    // regardless of what the server actually did.
    expect(screen.getByRole('button', { name: /close the day/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument();
  });

  it('a closed register offers Reopen, not Submit', async () => {
    mockGet.mockResolvedValue({
      data: payload({
        status: 'submitted',
        rows: [row({ counted: 4.5, variance: 0, variancePercent: 0, band: 'green' })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /reopen/i })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /close the day/i })).not.toBeInTheDocument();
  });

  it('a manager is not offered Reopen', async () => {
    mockUser.role = 'manager';
    mockGet.mockResolvedValue({
      data: payload({
        status: 'submitted',
        rows: [row({ counted: 4.5, band: 'green' })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument();
  });

  it('renders no emoji', async () => {
    const { container } = renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
