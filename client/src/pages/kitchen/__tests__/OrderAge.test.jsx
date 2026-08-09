// The pickup board must say when an order landed AND how long it has waited,
// and make a long wait visually obvious — that is what stops a settled-but-never-
// finished order from sitting there unnoticed for five hours.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import OrderAge from '../components/OrderAge.jsx';

afterEach(() => vi.useRealTimers());

function at(iso) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
}

describe('OrderAge', () => {
  it('shows both the arrival clock time and the elapsed wait', () => {
    at('2026-08-09T08:15:00Z');
    render(<OrderAge createdAt="2026-08-09T08:08:00Z" timeZone="UTC" locale="en-GB" />);
    expect(screen.getByText(/8:08/)).toBeInTheDocument();
    expect(screen.getByText(/7m ago/)).toBeInTheDocument();
  });

  it('reads a long wait in hours, not raw minutes', () => {
    at('2026-08-09T08:15:00Z');
    render(<OrderAge createdAt="2026-08-09T03:10:00Z" timeZone="UTC" locale="en-GB" />);
    expect(screen.getByText(/5h 05m ago/)).toBeInTheDocument();
  });

  it('stays quiet for a fresh order', () => {
    at('2026-08-09T08:15:00Z');
    const { container } = render(<OrderAge createdAt="2026-08-09T08:10:00Z" timeZone="UTC" />);
    expect(container.querySelector('[data-stale]')).toBeNull();
  });

  it('flags an order that has waited past the threshold', () => {
    at('2026-08-09T08:15:00Z');
    const { container } = render(<OrderAge createdAt="2026-08-09T07:00:00Z" timeZone="UTC" warnAfterMin={30} />);
    expect(container.querySelector('[data-stale="true"]')).not.toBeNull();
  });

  it('renders nothing without a timestamp', () => {
    const { container } = render(<OrderAge createdAt={null} />);
    expect(container.firstChild).toBeNull();
  });
});
