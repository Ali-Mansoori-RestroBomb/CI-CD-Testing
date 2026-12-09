/**
 * OfflineBanner — connection state, and the dismiss control for stuck offline ops.
 *
 * A dead-lettered op used to leave no way to clear it short of wiping the
 * tablet's site data, so a device that hit one race (offline queue replaying
 * an action the live path had already completed) nagged the red banner
 * forever. Dismissing is owner/manager-only with a confirm, since a stuck op
 * is exactly the shape of a genuinely un-applied punch as often as it is a
 * stale duplicate — see docs/superpowers/specs or the offline.controller.js
 * terminal-classification comments for why the server marks some failures
 * unretriable rather than dropping them silently.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

let connState;
vi.mock('../../../store/connectionStore.js', () => ({
  useConnectionStore: (sel) => sel(connState),
}));

let authRole = 'owner';
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: authRole } }),
}));

const removeOp = vi.fn(() => Promise.resolve());
let opsInOutbox = [];
vi.mock('../../../services/offlineOutbox.js', () => ({
  allOps: () => Promise.resolve(opsInOutbox),
  isDeadLettered: (op) => op?.deadLettered === true,
  removeOp: (...args) => removeOp(...args),
}));

import OfflineBanner from '../OfflineBanner.jsx';

beforeEach(() => {
  authRole = 'owner';
  removeOp.mockClear();
  opsInOutbox = [];
  connState = { online: true, unsyncedCount: 0, stuckCount: 0 };
});

describe('OfflineBanner', () => {
  it('renders nothing when online with nothing stuck', () => {
    const { container } = render(<OfflineBanner />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the amber offline banner, with the unsynced count', () => {
    connState = { online: false, unsyncedCount: 3, stuckCount: 0 };
    render(<OfflineBanner />);
    expect(screen.getByText(/Offline — saving on this device · 3 unsynced/)).toBeInTheDocument();
  });

  it('shows the red stuck banner even while online', () => {
    connState = { online: true, unsyncedCount: 0, stuckCount: 1 };
    render(<OfflineBanner />);
    expect(screen.getByText(/1 action on this device could not be saved/)).toBeInTheDocument();
  });

  it('a non-owner/manager role sees "show this to support" and cannot open details', async () => {
    authRole = 'cashier';
    connState = { online: true, unsyncedCount: 0, stuckCount: 1 };
    opsInOutbox = [{ clientOpId: 'a', opType: 'bill_done', tableId: 't1', deadLettered: true, lastError: 'No open session for this table' }];
    render(<OfflineBanner />);
    expect(screen.getByText(/show this to support/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button'));
    // Cashier gets no expandable detail — the op list never renders for them.
    await waitFor(() => expect(screen.queryByText(/No open session/)).toBeNull());
  });

  it('owner tapping the banner lists the stuck op with its error', async () => {
    connState = { online: true, unsyncedCount: 0, stuckCount: 1 };
    opsInOutbox = [
      { clientOpId: 'a', opType: 'bill_done', tableId: 't1', deadLettered: true, lastError: 'No open session for this table' },
      { clientOpId: 'b', opType: 'create_order', ref: 'A-3', deadLettered: false }, // still retrying — excluded
    ];
    render(<OfflineBanner />);
    fireEvent.click(screen.getByRole('button', { name: /could not be saved/ }));
    await waitFor(() => expect(screen.getByText(/No open session for this table/)).toBeInTheDocument());
    expect(screen.getByText('Close bill')).toBeInTheDocument();
    // Only the dead-lettered op shows — the still-retrying one is not "stuck".
    expect(screen.queryByText('A-3')).toBeNull();
  });

  it('dismiss asks for confirmation and removes the op only when confirmed', async () => {
    connState = { online: true, unsyncedCount: 0, stuckCount: 1 };
    opsInOutbox = [{ clientOpId: 'a', opType: 'bill_done', tableId: 't1', deadLettered: true, lastError: 'No open session for this table' }];
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<OfflineBanner />);
    fireEvent.click(screen.getByRole('button', { name: /could not be saved/ }));
    await waitFor(() => expect(screen.getByText('Dismiss')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Dismiss'));
    expect(confirmSpy).toHaveBeenCalled();
    expect(removeOp).not.toHaveBeenCalled();
    expect(screen.getByText('Close bill')).toBeInTheDocument(); // still there — not confirmed

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByText('Dismiss'));
    await waitFor(() => expect(removeOp).toHaveBeenCalledWith('a'));
    await waitFor(() => expect(screen.queryByText('Close bill')).toBeNull());

    confirmSpy.mockRestore();
  });
});
