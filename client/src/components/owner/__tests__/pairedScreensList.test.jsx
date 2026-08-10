import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import PairedScreensList from '../PairedScreensList.jsx';

describe('PairedScreensList', () => {
  const devices = [
    { deviceId: 'tv-1', deviceLabel: 'Kitchen TV', version: '1.0.0', connected: true, lastSeenAt: new Date().toISOString() },
    { deviceId: 'tv-2', deviceLabel: 'Pass TV', version: '1.0.0', connected: false, lastSeenAt: null },
  ];

  it('shows each screen and whether it is live', () => {
    render(<PairedScreensList devices={devices} onRevoke={vi.fn()} />);
    expect(screen.getByText('Kitchen TV')).toBeInTheDocument();
    expect(screen.getByText('Pass TV')).toBeInTheDocument();
    expect(screen.getByText(/live/i)).toBeInTheDocument();
    expect(screen.getByText(/offline/i)).toBeInTheDocument();
  });

  it('revokes the screen the operator picked, not the first one', () => {
    const onRevoke = vi.fn();
    render(<PairedScreensList devices={devices} onRevoke={onRevoke} />);
    fireEvent.click(screen.getAllByRole('button', { name: /remove/i })[1]);
    expect(onRevoke).toHaveBeenCalledWith('tv-2');
  });

  it('says so when no screen is paired yet', () => {
    render(<PairedScreensList devices={[]} onRevoke={vi.fn()} />);
    expect(screen.getByText(/no kitchen screen paired/i)).toBeInTheDocument();
  });

  // A fast double-click on the same row, before the caller's revokingId state
  // update commits, must not be able to fire a second DELETE for a device
  // that's already mid-revoke — the second call 404s and surfaces a spurious
  // error toast right after the success one.
  it('disables the Remove button for the screen currently being revoked, not the others', () => {
    render(<PairedScreensList devices={devices} onRevoke={vi.fn()} revokingId="tv-2" />);
    const buttons = screen.getAllByRole('button', { name: /remove/i });
    expect(buttons[0]).not.toBeDisabled();
    expect(buttons[1]).toBeDisabled();
  });

  it('leaves every Remove button enabled when nothing is in flight', () => {
    render(<PairedScreensList devices={devices} onRevoke={vi.fn()} />);
    for (const button of screen.getAllByRole('button', { name: /remove/i })) {
      expect(button).not.toBeDisabled();
    }
  });
});
