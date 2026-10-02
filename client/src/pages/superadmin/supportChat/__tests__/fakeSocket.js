import { vi } from 'vitest';

/** Records handlers (several per event) so a test can fire server events. */
export function makeSocket({ ack = { ok: true } } = {}) {
  const map = new Map();
  const sock = {
    on: vi.fn((ev, fn) => { if (!map.has(ev)) map.set(ev, new Set()); map.get(ev).add(fn); }),
    off: vi.fn((ev, fn) => { map.get(ev)?.delete(fn); }),
    emit: vi.fn(),
    emitWithAck: vi.fn().mockResolvedValue(ack),
    // socket.timeout(ms).emitWithAck(...) delegates to the same mock; the ms is recorded.
    timeout: vi.fn((ms) => { sock.lastTimeout = ms; return { emitWithAck: (...a) => sock.emitWithAck(...a) }; }),
    fire: (ev, payload) => { for (const fn of [...(map.get(ev) || [])]) fn(payload); },
    count: (ev) => map.get(ev)?.size || 0,
  };
  return sock;
}
