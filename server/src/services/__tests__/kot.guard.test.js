import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../printer.service.js', () => ({
  queuePrintJob: vi.fn().mockResolvedValue({ _id: 'job1' }),
  printOrderReceipt: vi.fn(),
  bufDoubleHeight: vi.fn(() => Buffer.alloc(0)),
  bufInverse: vi.fn(() => Buffer.alloc(0)),
}));

// Mock Order model to avoid Mongoose connection
vi.mock('../../models/Order.js', () => ({
  default: { findByIdAndUpdate: vi.fn().mockResolvedValue(null) },
}));

import { queuePrintJob } from '../printer.service.js';
import { printOrderKOT } from '../kot.service.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const restaurant = {
  _id: 'r',
  name: 'Test Restaurant',
  settings: { kot: { enabled: true }, printerType: 'agent' },
};

test('printOrderKOT skips orders with dataOrigin.kind != native', async () => {
  const order = {
    _id: 'x',
    dataOrigin: { kind: 'petpooja' },
    items: [{ name: 'Butter Chicken', quantity: 1 }],
    kotPrints: [],
  };
  await printOrderKOT(order, restaurant, { triggeredBy: 'test' });
  expect(queuePrintJob).not.toHaveBeenCalled();
});

test('printOrderKOT runs for native orders', async () => {
  const order = {
    _id: 'y',
    dataOrigin: { kind: 'native' },
    items: [{ name: 'Dal Makhani', quantity: 2 }],
    kotPrints: [],
  };
  await printOrderKOT(order, restaurant, { triggeredBy: 'test' });
  expect(queuePrintJob).toHaveBeenCalled();
});

test('printOrderKOT runs for orders with no dataOrigin (legacy rows)', async () => {
  vi.clearAllMocks();
  const order = {
    _id: 'z',
    items: [{ name: 'Naan', quantity: 1 }],
    kotPrints: [],
  };
  await printOrderKOT(order, restaurant, { triggeredBy: 'test' });
  expect(queuePrintJob).toHaveBeenCalled();
});

// ─── Parametrised over all 5 imported dataOrigin.kind values ─────────────────

const IMPORTED_KINDS = ['petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365'];

for (const kind of IMPORTED_KINDS) {
  test(`printOrderKOT skips orders with dataOrigin.kind = '${kind}'`, async () => {
    vi.clearAllMocks();
    const order = { _id: `skip-${kind}`, dataOrigin: { kind }, items: [{ name: 'X', quantity: 1 }], kotPrints: [] };
    await printOrderKOT(order, restaurant, { triggeredBy: 'test' });
    expect(queuePrintJob).not.toHaveBeenCalled();
  });
}

test('printOrderKOT with dataOrigin.kind = "native" (explicit) → NOT skipped', async () => {
  vi.clearAllMocks();
  const order = { _id: 'native-explicit', dataOrigin: { kind: 'native' }, items: [{ name: 'Y', quantity: 1 }], kotPrints: [] };
  await printOrderKOT(order, restaurant, { triggeredBy: 'test' });
  expect(queuePrintJob).toHaveBeenCalled();
});

test('printOrderKOT with dataOrigin undefined (legacy data) → NOT skipped', async () => {
  vi.clearAllMocks();
  const order = { _id: 'legacy-data', items: [{ name: 'Z', quantity: 1 }], kotPrints: [] };
  await printOrderKOT(order, restaurant, { triggeredBy: 'test' });
  expect(queuePrintJob).toHaveBeenCalled();
});
