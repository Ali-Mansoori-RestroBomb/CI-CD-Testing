import { render, screen, fireEvent, act, renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../services/notificationSounds.js', () => ({ playTone: vi.fn() }));
import { playTone } from '../../../../services/notificationSounds.js';
import { punchAckToken, punchAckOn, usePunchAck } from '../punchAck.jsx';

describe('punchAckToken — what the cashier calls out', () => {
  it('is the token number the server minted', () => {
    expect(punchAckToken({ tokenNumber: 12, orderNumber: 'ORD-0412' })).toBe('12');
  });
  it('falls back to the order number when a punch has no token', () => {
    expect(punchAckToken({ orderNumber: 'ORD-0412' })).toBe('ORD-0412');
  });
  it('reads through the { order } wrapper the add-items round answers with', () => {
    expect(punchAckToken({ order: { tokenNumber: 31 } })).toBe('31');
  });
  it('is empty for a response carrying neither, rather than "undefined"', () => {
    expect(punchAckToken({})).toBe('');
    expect(punchAckToken(undefined)).toBe('');
  });
});

describe('punchAckOn — the store switch', () => {
  it('is on only when flags.flashTilesPunchAck is true', () => {
    expect(punchAckOn({ flags: { flashTilesPunchAck: true } })).toBe(true);
    expect(punchAckOn({ flags: {} })).toBe(false);
    expect(punchAckOn(undefined)).toBe(false);
  });
});

describe('usePunchAck — popup + beep after a successful punch', () => {
  beforeEach(() => { vi.useFakeTimers(); playTone.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });

  const Host = ({ enabled, order }) => {
    const { popup, notify } = usePunchAck(enabled);
    return (<><button onClick={() => notify(order)}>punch</button>{popup}</>);
  };

  it('shows "Order punched" with the token big enough to call out', () => {
    render(<Host enabled order={{ tokenNumber: 7 }} />);
    fireEvent.click(screen.getByText('punch'));
    const dialog = screen.getByRole('status');
    expect(dialog).toHaveTextContent('Order punched');
    expect(screen.getByTestId('punch-ack-token')).toHaveTextContent('7');
  });

  it('beeps once per punch', () => {
    render(<Host enabled order={{ tokenNumber: 7 }} />);
    fireEvent.click(screen.getByText('punch'));
    expect(playTone).toHaveBeenCalledTimes(1);
  });

  it('closes itself after 3 seconds so it never blocks the next order', () => {
    render(<Host enabled order={{ tokenNumber: 7 }} />);
    fireEvent.click(screen.getByText('punch'));
    act(() => { vi.advanceTimersByTime(2900); });
    expect(screen.getByRole('status')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('closes on a tap', () => {
    render(<Host enabled order={{ tokenNumber: 7 }} />);
    fireEvent.click(screen.getByText('punch'));
    fireEvent.click(screen.getByRole('status'));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('a second punch inside 3 seconds shows the NEW token and restarts the clock', () => {
    const { rerender } = render(<Host enabled order={{ tokenNumber: 7 }} />);
    fireEvent.click(screen.getByText('punch'));
    act(() => { vi.advanceTimersByTime(2000); });
    rerender(<Host enabled order={{ tokenNumber: 8 }} />);
    fireEvent.click(screen.getByText('punch'));
    expect(screen.getByTestId('punch-ack-token')).toHaveTextContent('8');
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(playTone).toHaveBeenCalledTimes(2);
  });

  it('does nothing at a store without the switch — no popup, no sound', () => {
    render(<Host enabled={false} order={{ tokenNumber: 7 }} />);
    fireEvent.click(screen.getByText('punch'));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(playTone).not.toHaveBeenCalled();
  });
});
