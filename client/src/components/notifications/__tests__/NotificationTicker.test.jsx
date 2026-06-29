import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import NotificationTicker from '../NotificationTicker.jsx';

// ── helpers ──────────────────────────────────────────────────────────────────

function makeItem(id, severity, status, title, body) {
  return {
    _id: id,
    type: 'alert',
    title: title ?? `${severity}-${status}-${id}`,
    body:  body  ?? `body-${id}`,
    severity,
    status,
    createdAt: new Date().toISOString(),
  };
}

const HIGH_UNREAD_1 = makeItem('h1', 'high', 'unread', 'High Alert 1', 'High body 1');
const HIGH_UNREAD_2 = makeItem('h2', 'high', 'unread', 'High Alert 2', 'High body 2');
const LOW_UNREAD    = makeItem('l1', 'low',  'unread', 'Low Info',     'Low body');
const HIGH_READ     = makeItem('r1', 'high', 'read',   'Read High',    'Read body');
const INFO_UNREAD   = makeItem('i1', 'info', 'unread', 'Info Unread',  'Info body');

const MIXED = [HIGH_UNREAD_1, HIGH_UNREAD_2, LOW_UNREAD, HIGH_READ, INFO_UNREAD];

// ── restore real timers after every test ─────────────────────────────────────

afterEach(() => {
  vi.useRealTimers();
});

// ── tests ─────────────────────────────────────────────────────────────────────

describe('NotificationTicker', () => {
  it('shows only high+unread items; low/info/read items are not rendered', () => {
    render(<NotificationTicker items={MIXED} onOpen={vi.fn()} />);

    // First high+unread item IS visible.
    expect(screen.getByText('High Alert 1')).toBeInTheDocument();

    // Lower-severity or already-read items must not appear.
    expect(screen.queryByText('Low Info')).not.toBeInTheDocument();
    expect(screen.queryByText('Read High')).not.toBeInTheDocument();
    expect(screen.queryByText('Info Unread')).not.toBeInTheDocument();
  });

  it('renders nothing (null) when there are no high+unread items', () => {
    const { container } = render(
      <NotificationTicker items={[LOW_UNREAD, HIGH_READ]} onOpen={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('auto-rotates to the next item after ~5 s with fake timers', () => {
    vi.useFakeTimers();

    render(
      <NotificationTicker
        items={[HIGH_UNREAD_1, HIGH_UNREAD_2]}
        onOpen={vi.fn()}
      />
    );

    // Index 0 shown first.
    expect(screen.getByText('High Alert 1')).toBeInTheDocument();

    // Advance 5 s — should rotate to index 1.
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.getByText('High Alert 2')).toBeInTheDocument();
  });

  it('calls onOpen when the ticker strip is clicked', () => {
    const onOpen = vi.fn();
    render(<NotificationTicker items={[HIGH_UNREAD_1]} onOpen={onOpen} />);

    fireEvent.click(screen.getByRole('alert'));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('hides the ticker when dismiss is clicked and does NOT call onOpen', () => {
    const onOpen = vi.fn();
    render(<NotificationTicker items={[HIGH_UNREAD_1]} onOpen={onOpen} />);

    // Dismiss via the × button.
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));

    // Strip should no longer be in the DOM.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // onOpen must not have been triggered.
    expect(onOpen).not.toHaveBeenCalled();
  });
});
