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
