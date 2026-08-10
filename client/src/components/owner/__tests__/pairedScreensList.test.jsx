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
});
