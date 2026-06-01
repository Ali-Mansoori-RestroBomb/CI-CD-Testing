import { vi, test, expect, beforeEach } from 'vitest';

// Mock heavy model/service dependencies that order.socket.js imports
vi.mock('../../services/auth.service.js', () => ({
  verifyToken: vi.fn(),
}));
vi.mock('../../models/WaitlistEntry.js', () => ({
  default: { findOne: vi.fn() },
}));
vi.mock('../../models/Restaurant.js', () => ({
  default: { findOne: vi.fn(), updateOne: vi.fn() },
}));
vi.mock('../../models/PrintJob.js', () => ({
  default: { find: vi.fn(() => ({ sort: vi.fn(() => ({ lean: vi.fn().mockResolvedValue([]) })) })) },
}));

import { emitOrderNew } from '../order.socket.js';

const makeIo = () => ({
  to: vi.fn().mockReturnThis(),
  emit: vi.fn(),
});

beforeEach(() => {
  vi.clearAllMocks();
});

test('emitOrderNew does not emit for imported order (petpooja)', () => {
  const io = makeIo();
  const order = {
    _id: 'o1',
    dataOrigin: { kind: 'petpooja' },
    orderNumber: 'ORD-0001',
  };
  emitOrderNew(io, 'restaurant1', order);
  expect(io.to).not.toHaveBeenCalled();
  expect(io.emit).not.toHaveBeenCalled();
});

test('emitOrderNew does not emit for imported order (dotpe)', () => {
  const io = makeIo();
  const order = {
    _id: 'o2',
    dataOrigin: { kind: 'dotpe' },
    orderNumber: 'ORD-0002',
  };
  emitOrderNew(io, 'restaurant1', order);
  expect(io.to).not.toHaveBeenCalled();
});

test('emitOrderNew emits order:new for native orders', () => {
  const io = makeIo();
  const order = {
    _id: 'o3',
    dataOrigin: { kind: 'native' },
    orderNumber: 'ORD-0003',
  };
  emitOrderNew(io, 'restaurant1', order);
  expect(io.to).toHaveBeenCalledWith('restaurant:restaurant1');
  expect(io.emit).toHaveBeenCalledWith('order:new', order);
});

test('emitOrderNew emits order:new for orders with no dataOrigin (legacy rows)', () => {
  const io = makeIo();
  const order = {
    _id: 'o4',
    orderNumber: 'ORD-0004',
  };
  emitOrderNew(io, 'restaurant1', order);
  expect(io.to).toHaveBeenCalledWith('restaurant:restaurant1');
  expect(io.emit).toHaveBeenCalledWith('order:new', order);
});

// ─── Parametrised over all 5 imported dataOrigin.kind values ─────────────────

const IMPORTED_KINDS = ['petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365'];

for (const kind of IMPORTED_KINDS) {
  test(`emitOrderNew does not emit for imported order (${kind})`, () => {
    const io = makeIo();
    const order = { _id: `skip-${kind}`, dataOrigin: { kind }, orderNumber: `ORD-${kind.toUpperCase()}` };
    emitOrderNew(io, 'restaurant1', order);
    expect(io.to).not.toHaveBeenCalled();
    expect(io.emit).not.toHaveBeenCalled();
  });
}

test('emitOrderNew with dataOrigin.kind = "native" (explicit) → DOES emit', () => {
  const io = makeIo();
  const order = { _id: 'native-emit', dataOrigin: { kind: 'native' }, orderNumber: 'ORD-NAT' };
  emitOrderNew(io, 'restaurant1', order);
  expect(io.to).toHaveBeenCalledWith('restaurant:restaurant1');
  expect(io.emit).toHaveBeenCalledWith('order:new', order);
});

test('emitOrderNew with dataOrigin undefined (legacy) → DOES emit', () => {
  const io = makeIo();
  const order = { _id: 'legacy-emit', orderNumber: 'ORD-LEGACY' };
  emitOrderNew(io, 'restaurant1', order);
  expect(io.to).toHaveBeenCalledWith('restaurant:restaurant1');
  expect(io.emit).toHaveBeenCalledWith('order:new', order);
});
