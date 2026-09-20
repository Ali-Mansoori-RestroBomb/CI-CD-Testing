import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/hr.js', () => ({
  listKiosks: vi.fn(),
  revokeKiosk: vi.fn(),
  startKioskPair: vi.fn(),
}));

import * as hrApi from '../../../api/hr.js';
import PairedKiosksList from '../PairedKiosksList.jsx';

const kiosks = [
  { deviceId: 'tab-1', deviceLabel: 'Front counter', lastSeenAt: new Date().toISOString(), createdAt: new Date().toISOString(), connected: true },
  { deviceId: 'tab-2', deviceLabel: 'Back counter', lastSeenAt: null, createdAt: new Date().toISOString(), connected: false },
];

beforeEach(() => {
  vi.resetAllMocks();
  window.confirm = vi.fn(() => true);
});

describe('PairedKiosksList', () => {
  test('lists paired tablets with their live/last-seen state', async () => {
    hrApi.listKiosks.mockResolvedValue({ kiosks });
    render(<PairedKiosksList restaurantId="r1" isOwner />);

    expect(await screen.findByText('Front counter')).toBeInTheDocument();
    expect(screen.getByText('Back counter')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Never used')).toBeInTheDocument();
  });

  test('an empty list reads as "no tablets", not a blank screen', async () => {
    hrApi.listKiosks.mockResolvedValue({ kiosks: [] });
    render(<PairedKiosksList restaurantId="r1" isOwner />);
    expect(await screen.findByText(/no tablets paired yet/i)).toBeInTheDocument();
  });

  // ADDITION (task-13 self-review): revoke is owner-only server-side
  // (hr.routes.js: DELETE .../kiosks/:deviceId gates on requireOwner, unlike
  // the GET which is owner-or-manager). A manager reaching this screen must
  // not see a control the server will 403 — the UI hides it rather than
  // showing it disabled.
  test('hides Pair and Unpair from a non-owner', async () => {
    hrApi.listKiosks.mockResolvedValue({ kiosks });
    render(<PairedKiosksList restaurantId="r1" isOwner={false} />);

    await screen.findByText('Front counter');
    expect(screen.queryByRole('button', { name: /pair a tablet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /unpair/i })).not.toBeInTheDocument();
  });

  test('an owner can unpair a tablet after confirming', async () => {
    hrApi.listKiosks.mockResolvedValue({ kiosks });
    hrApi.revokeKiosk.mockResolvedValue({ ok: true });
    render(<PairedKiosksList restaurantId="r1" isOwner />);

    await screen.findByText('Front counter');
    const unpairButtons = screen.getAllByRole('button', { name: /unpair/i });
    await userEvent.click(unpairButtons[0]);

    expect(window.confirm).toHaveBeenCalled();
    await waitFor(() => expect(hrApi.revokeKiosk).toHaveBeenCalledWith('r1', 'tab-1'));
  });

  test('declining the confirm never calls the API', async () => {
    hrApi.listKiosks.mockResolvedValue({ kiosks });
    window.confirm = vi.fn(() => false);
    render(<PairedKiosksList restaurantId="r1" isOwner />);

    await screen.findByText('Front counter');
    await userEvent.click(screen.getAllByRole('button', { name: /unpair/i })[0]);

    expect(hrApi.revokeKiosk).not.toHaveBeenCalled();
  });

  test('a load failure is shown, not silently swallowed into an empty list', async () => {
    hrApi.listKiosks.mockRejectedValue({ response: { data: { error: 'kiosks endpoint blew up' } } });
    render(<PairedKiosksList restaurantId="r1" isOwner />);

    expect(await screen.findByText(/kiosks endpoint blew up/i)).toBeInTheDocument();
    expect(screen.queryByText(/no tablets paired yet/i)).not.toBeInTheDocument();
  });
});
