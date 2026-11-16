// client/src/pages/kitchen/__tests__/useKdsPlan.test.jsx
import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getMock = vi.fn();
vi.mock('../../../api/axiosInstance.js', () => ({ default: { get: (...a) => getMock(...a) } }));

import useKdsPlan from '../useKdsPlan.js';

function makeSocket() {
  const handlers = {};
  return {
    on: (ev, fn) => { handlers[ev] = fn; },
    off: vi.fn(),
    emit: (ev) => handlers[ev] && handlers[ev](),
    _handlers: handlers,
  };
}

describe('useKdsPlan', () => {
  beforeEach(() => { getMock.mockReset(); });

  it('fetches the plan on mount', async () => {
    getMock.mockResolvedValue({ data: { lanes: [], primaryKey: 'dine_in', generatedAt: 1 } });
    const socket = makeSocket();
    const { result } = renderHook(() => useKdsPlan({ restaurantId: 'r1', socket }));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    expect(getMock).toHaveBeenCalledWith('/restaurants/r1/kds/plan');
    expect(result.current.plan.primaryKey).toBe('dine_in');
  });

  it('refetches when an order:updated socket event arrives', async () => {
    getMock.mockResolvedValue({ data: { lanes: [], primaryKey: 'dine_in', generatedAt: 1 } });
    const socket = makeSocket();
    renderHook(() => useKdsPlan({ restaurantId: 'r1', socket }));
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));
    act(() => { socket.emit('order:updated'); });
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
  });
});
