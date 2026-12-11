/**
 * Vitest: useIdleReset — inactivity watchdog that fires `onIdle` once after
 * `timeoutMs` with no user activity, resets on pointer/touch/key activity,
 * and stays fully inert while `enabled` is false.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { useIdleReset } from '../useIdleReset.js';

function Harness({ enabled, timeoutMs, onIdle }) {
  useIdleReset({ enabled, timeoutMs, onIdle });
  return null;
}

describe('useIdleReset', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fires onIdle once after timeoutMs with no activity', () => {
    const onIdle = vi.fn();
    render(<Harness enabled timeoutMs={60000} onIdle={onIdle} />);

    act(() => {
      vi.advanceTimersByTime(60000);
    });

    expect(onIdle).toHaveBeenCalledTimes(1);

    // stays fired-once, not repeating on further ticks
    act(() => {
      vi.advanceTimersByTime(60000);
    });
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('resets the timer on activity so onIdle only fires after a full quiet period', () => {
    const onIdle = vi.fn();
    render(<Harness enabled timeoutMs={60000} onIdle={onIdle} />);

    act(() => {
      vi.advanceTimersByTime(50000);
    });
    expect(onIdle).not.toHaveBeenCalled();

    // activity at the 50s mark resets the clock
    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });

    act(() => {
      vi.advanceTimersByTime(50000);
    });
    expect(onIdle).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('never fires onIdle when disabled', () => {
    const onIdle = vi.fn();
    render(<Harness enabled={false} timeoutMs={60000} onIdle={onIdle} />);

    act(() => {
      vi.advanceTimersByTime(120000);
    });

    expect(onIdle).not.toHaveBeenCalled();
  });

  it('tears down its timer when enabled flips to false mid-countdown', () => {
    const onIdle = vi.fn();
    const { rerender } = render(<Harness enabled timeoutMs={60000} onIdle={onIdle} />);

    act(() => {
      vi.advanceTimersByTime(30000);
    });

    rerender(<Harness enabled={false} timeoutMs={60000} onIdle={onIdle} />);

    act(() => {
      vi.advanceTimersByTime(60000);
    });

    expect(onIdle).not.toHaveBeenCalled();
  });
});
