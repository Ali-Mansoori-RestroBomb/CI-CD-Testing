import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import KdsScreensSection from '../KdsScreensSection.jsx';

vi.mock('../../../../../api/printAgent.js', () => ({
  listKdsDevices: vi.fn(),
  revokeKdsDevice: vi.fn(),
  startKdsPairing: vi.fn(),
}));

import { listKdsDevices, revokeKdsDevice } from '../../../../../api/printAgent.js';

const RESTAURANT = { settings: { kitchen: { mode: 'kds' } } };

const DEVICES = [
  { deviceId: 'tv-1', deviceLabel: 'Kitchen TV', version: '1.0.0', connected: true, lastSeenAt: new Date().toISOString() },
];

describe('KdsScreensSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads and shows paired screens on mount', async () => {
    listKdsDevices.mockResolvedValue({ devices: DEVICES, total: 1 });

    render(<KdsScreensSection restaurant={RESTAURANT} notify={vi.fn()} />);

    expect(screen.getByText(/loading paired screens/i)).toBeInTheDocument();
    await waitFor(() => expect(listKdsDevices).toHaveBeenCalled());
    await screen.findByText('Kitchen TV');
    expect(screen.queryByText(/loading paired screens/i)).not.toBeInTheDocument();
  });

  it('says Never connected for a screen that never checked in', async () => {
    listKdsDevices.mockResolvedValue({ devices: [{ deviceId: 'tv-9', deviceLabel: 'Pass TV', stale: true, lastSeenAt: null }], total: 1 });

    render(<KdsScreensSection restaurant={RESTAURANT} notify={vi.fn()} />);

    await screen.findByText(/never connected/i);
  });

  it('shows the empty state when nothing is paired yet', async () => {
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<KdsScreensSection restaurant={RESTAURANT} notify={vi.fn()} />);

    await screen.findByText(/no kitchen screen paired/i);
  });

  it('shows a load error instead of getting stuck on "Loading…" forever', async () => {
    listKdsDevices.mockRejectedValue({ response: { data: { error: 'network down' } } });

    render(<KdsScreensSection restaurant={RESTAURANT} notify={vi.fn()} />);

    await screen.findByText(/could not load paired screens: network down/i);
  });

  it('revoke: confirm → revokeKdsDevice called → list reloads → success notify', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    listKdsDevices
      .mockResolvedValueOnce({ devices: DEVICES, total: 1 })
      .mockResolvedValueOnce({ devices: [], total: 0 });
    revokeKdsDevice.mockResolvedValue({ ok: true });
    const notify = vi.fn();

    render(<KdsScreensSection restaurant={RESTAURANT} notify={notify} />);
    await screen.findByText('Kitchen TV');

    fireEvent.click(screen.getByRole('button', { name: /remove kitchen tv/i }));

    await waitFor(() => expect(revokeKdsDevice).toHaveBeenCalledWith('tv-1'));
    await waitFor(() => expect(listKdsDevices).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('success', expect.stringMatching(/removed/i)));
    await screen.findByText(/no kitchen screen paired/i);
  });

  it('revoke: does nothing when the confirm dialog is dismissed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    listKdsDevices.mockResolvedValue({ devices: DEVICES, total: 1 });
    const notify = vi.fn();

    render(<KdsScreensSection restaurant={RESTAURANT} notify={notify} />);
    await screen.findByText('Kitchen TV');

    fireEvent.click(screen.getByRole('button', { name: /remove kitchen tv/i }));

    expect(revokeKdsDevice).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('revoke: on failure, notifies error and leaves the device in the list', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    listKdsDevices.mockResolvedValue({ devices: DEVICES, total: 1 });
    revokeKdsDevice.mockRejectedValue({ response: { data: { error: 'device not found' } } });
    const notify = vi.fn();

    render(<KdsScreensSection restaurant={RESTAURANT} notify={notify} />);
    await screen.findByText('Kitchen TV');

    fireEvent.click(screen.getByRole('button', { name: /remove kitchen tv/i }));

    await waitFor(() => expect(revokeKdsDevice).toHaveBeenCalledWith('tv-1'));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', 'device not found'));
    // The row is still there — a failed revoke must not vanish the device from view.
    expect(screen.getByText('Kitchen TV')).toBeInTheDocument();
  });

  it('disables the Remove button for the row currently mid-revoke', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    listKdsDevices.mockResolvedValue({ devices: DEVICES, total: 1 });
    // Never resolves — holds the section in the "mid-revoke" state so the
    // disabled prop can be observed before the request settles.
    let releaseRevoke;
    revokeKdsDevice.mockReturnValue(new Promise((resolve) => { releaseRevoke = resolve; }));

    render(<KdsScreensSection restaurant={RESTAURANT} notify={vi.fn()} />);
    await screen.findByText('Kitchen TV');

    const button = screen.getByRole('button', { name: /remove kitchen tv/i });
    fireEvent.click(button);

    await waitFor(() => expect(button).toBeDisabled());

    await act(async () => {
      releaseRevoke({ ok: true });
      await Promise.resolve();
    });
  });
});
