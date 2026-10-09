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

  /**
   * The TV prints "Screen id: <first 8>" on its own host screen. Without the same
   * 8 characters here, two TVs paired without a label both render as "Kitchen
   * screen" (the server's fallback) and Remove is a coin toss over which wall
   * goes blank.
   */
  it('shows each screen id, the same 8 characters the TV prints on itself', () => {
    const unlabelled = [
      { deviceId: '3f7a91c2-aaaa-4bbb-8ccc-ddddeeeeffff', deviceLabel: 'Kitchen screen', connected: true },
      { deviceId: '91b0e4d5-aaaa-4bbb-8ccc-ddddeeeeffff', deviceLabel: 'Kitchen screen', connected: false },
    ];
    render(<PairedScreensList devices={unlabelled} onRevoke={vi.fn()} />);

    expect(screen.getByText(/screen id: 3f7a91c2$/i)).toBeInTheDocument();
    expect(screen.getByText(/screen id: 91b0e4d5$/i)).toBeInTheDocument();
  });

  // Two identically-named rows must still be distinguishable to a screen reader,
  // and to a test — the accessible name is the only thing that separates them.
  it('names each Remove button by the screen id when the labels collide', () => {
    const unlabelled = [
      { deviceId: '3f7a91c2-aaaa', deviceLabel: 'Kitchen screen', connected: true },
      { deviceId: '91b0e4d5-aaaa', deviceLabel: 'Kitchen screen', connected: false },
    ];
    const onRevoke = vi.fn();
    render(<PairedScreensList devices={unlabelled} onRevoke={onRevoke} />);

    fireEvent.click(screen.getByRole('button', { name: /screen id 91b0e4d5/i }));

    expect(onRevoke).toHaveBeenCalledWith('91b0e4d5-aaaa');
  });

  it('renders two rows sharing a deviceId without a React key clash', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<PairedScreensList devices={[
      { deviceId: 'tv-dup', deviceLabel: 'Old row', connected: false },
      { deviceId: 'tv-dup', deviceLabel: 'New row', connected: true },
    ]} onRevoke={() => {}} />);
    expect(screen.getByText('Old row')).toBeInTheDocument();
    expect(screen.getByText('New row')).toBeInTheDocument();
    expect(err.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
    err.mockRestore();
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

/**
 * Which board each screen renders. A screen is paired first and pointed at a board
 * after, so an owner can repurpose one already hanging on the wall without
 * re-pairing it.
 */
describe('choosing what a screen shows', () => {
  const devices = [
    { deviceId: 'dev-a', deviceLabel: 'Kitchen TV', connected: true, screen: 'kitchen' },
    { deviceId: 'dev-b', deviceLabel: 'Counter TV', connected: true, screen: 'pickup' },
  ];

  it('reflects what each screen is set to', () => {
    render(<PairedScreensList devices={devices} onRevoke={() => {}} onScreenChange={() => {}} />);
    expect(screen.getByLabelText('What Kitchen TV shows').value).toBe('kitchen');
    expect(screen.getByLabelText('What Counter TV shows').value).toBe('pickup');
  });

  it('reports the change with the device it belongs to', () => {
    const onScreenChange = vi.fn();
    render(<PairedScreensList devices={devices} onRevoke={() => {}} onScreenChange={onScreenChange} />);
    fireEvent.change(screen.getByLabelText('What Kitchen TV shows'), { target: { value: 'pickup' } });
    expect(onScreenChange).toHaveBeenCalledWith('dev-a', 'pickup');
  });

  it('treats a screen with no setting as a kitchen board', () => {
    // Every screen paired before this existed. Defaulting the other way would turn
    // live kitchen boards into pickup boards.
    render(<PairedScreensList devices={[{ deviceId: 'x', deviceLabel: 'Old TV' }]} onRevoke={() => {}} onScreenChange={() => {}} />);
    expect(screen.getByLabelText('What Old TV shows').value).toBe('kitchen');
  });

  it('disables the row being saved', () => {
    render(<PairedScreensList devices={devices} onRevoke={() => {}} onScreenChange={() => {}} savingId="dev-a" />);
    expect(screen.getByLabelText('What Kitchen TV shows').disabled).toBe(true);
    expect(screen.getByLabelText('What Counter TV shows').disabled).toBe(false);
  });

  it('hides the control entirely when no handler is given', () => {
    render(<PairedScreensList devices={devices} onRevoke={() => {}} />);
    expect(screen.queryByLabelText('What Kitchen TV shows')).toBeNull();
  });
});
