// client/src/pages/owner/spotmap/__tests__/spotMapPullToRefresh.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import usePullToRefresh from '../../../../hooks/usePullToRefresh.js';
import PullIndicator from '../../../../components/ui/PullIndicator.jsx';

// Mirrors how SpotMapPage/QsrPosPage attach: an inner scroll container, not the page.
function Harness({ onRefresh }) {
  const ref = useRef(null);
  const pull = usePullToRefresh(onRefresh, { scrollRef: ref });
  return (
    <div ref={ref} data-testid="scroller" className="overflow-y-auto overscroll-contain">
      <PullIndicator state={pull.state} distance={pull.distance} />
      <div style={{ height: 2000 }} />
    </div>
  );
}

function fire(target, type, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  e.changedTouches = [{ clientX: x, clientY: y }];
  target.dispatchEvent(e);
}

beforeEach(() => {
  window.matchMedia = vi.fn((q) => ({ matches: q === '(display-mode: fullscreen)', media: q, addEventListener: () => {}, removeEventListener: () => {} }));
});

describe('POS pull to refresh', () => {
  it('refetches when the inner container is pulled from its top', async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const { getByTestId } = render(<Harness onRefresh={onRefresh} />);
    const el = getByTestId('scroller');
    act(() => { fire(el, 'touchstart', 0, 0); fire(el, 'touchmove', 0, 300); fire(el, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it('does not fire when that container is scrolled down', () => {
    const onRefresh = vi.fn();
    const { getByTestId } = render(<Harness onRefresh={onRefresh} />);
    const el = getByTestId('scroller');
    Object.defineProperty(el, 'scrollTop', { value: 400, writable: true, configurable: true });
    act(() => { fire(el, 'touchstart', 0, 0); fire(el, 'touchmove', 0, 300); fire(el, 'touchend', 0, 300); });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('does not fire on a horizontal swipe across the category rail', () => {
    const onRefresh = vi.fn();
    const { getByTestId } = render(<Harness onRefresh={onRefresh} />);
    const el = getByTestId('scroller');
    act(() => { fire(el, 'touchstart', 0, 0); fire(el, 'touchmove', 250, 40); fire(el, 'touchend', 250, 40); });
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
