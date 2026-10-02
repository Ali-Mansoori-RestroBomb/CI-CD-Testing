import { vi } from 'vitest';

/** Records handlers (several per event) so a test can fire server events. */
export function makeSocket() {
  const map = new Map();
  return {
    on: vi.fn((ev, fn) => { if (!map.has(ev)) map.set(ev, new Set()); map.get(ev).add(fn); }),
    off: vi.fn((ev, fn) => { map.get(ev)?.delete(fn); }),
    emit: vi.fn(),
    emitWithAck: vi.fn().mockResolvedValue({ ok: true }),
    fire: (ev, payload) => { for (const fn of [...(map.get(ev) || [])]) fn(payload); },
    count: (ev) => map.get(ev)?.size || 0,
  };
}
