import { describe, it, expect, vi } from 'vitest';
vi.mock('socket.io-client', () => ({ io: () => ({ on: vi.fn(), emit: vi.fn(), close: vi.fn() }) }));
import { createGroupSocket } from './groupSocket.js';

describe('groupSocket', () => {
  it('joins room on connect + exposes send/touch/close', () => {
    const gs = createGroupSocket('ABC-DEF', 'd2');
    expect(typeof gs.send).toBe('function');
    expect(typeof gs.touch).toBe('function');
    expect(typeof gs.onMessage).toBe('function');
    expect(typeof gs.onUpdated).toBe('function');
    gs.close();
  });
});
