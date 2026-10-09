import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const sockets = [];
vi.mock('socket.io-client', () => ({
  io: vi.fn((url, opts) => { const s = { url, opts, disconnect: vi.fn() }; sockets.push(s); return s; }),
}));
import { io } from 'socket.io-client';
import { useAdminSocket } from '../useAdminSocket.js';

describe('useAdminSocket', () => {
  beforeEach(() => { sockets.length = 0; vi.clearAllMocks(); });

  it('opens one /admin socket with credentials and disconnects on unmount', () => {
    const { result, unmount, rerender } = renderHook(() => useAdminSocket());
    rerender();
    expect(io).toHaveBeenCalledTimes(1);
    expect(io.mock.calls[0][0]).toMatch(/\/admin$/);
    expect(io.mock.calls[0][1]).toMatchObject({ withCredentials: true });
    expect(result.current).toBe(sockets[0]);
    unmount();
    expect(sockets[0].disconnect).toHaveBeenCalledTimes(1);
  });
});
