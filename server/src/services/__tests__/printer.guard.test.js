import { vi, test, expect, beforeEach } from 'vitest';

// Mock PrintJob model to avoid Mongoose connection
vi.mock('../../models/PrintJob.js', () => ({
  default: {
    create: vi.fn().mockResolvedValue({ _id: 'job1', printerKey: 'bill', payload: '', label: '', type: 'receipt' }),
  },
}));

// Mock sessionBill service dependency
vi.mock('../sessionBill.service.js', () => ({
  isItemVoided: vi.fn(() => false),
}));

import PrintJob from '../../models/PrintJob.js';
import { printOrderReceipt } from '../printer.service.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const baseRestaurant = {
  _id: 'r1',
  name: 'Test Restaurant',
  settings: { printerType: 'agent' },
};

test('printOrderReceipt skips orders with dataOrigin.kind != native', async () => {
  const order = {
    _id: 'o1',
    dataOrigin: { kind: 'petpooja' },
    orderNumber: 'ORD-0001',
    items: [{ name: 'Paneer Tikka', quantity: 1, price: 200 }],
    total: 200,
  };
  await printOrderReceipt(order, baseRestaurant);
  expect(PrintJob.create).not.toHaveBeenCalled();
});

test('printOrderReceipt skips for tmbill origin', async () => {
  const order = {
    _id: 'o2',
    dataOrigin: { kind: 'tmbill' },
    orderNumber: 'ORD-0002',
    items: [{ name: 'Roti', quantity: 2, price: 20 }],
    total: 40,
  };
  await printOrderReceipt(order, baseRestaurant);
  expect(PrintJob.create).not.toHaveBeenCalled();
});

test('printOrderReceipt runs for native orders', async () => {
  const order = {
    _id: 'o3',
    dataOrigin: { kind: 'native' },
    orderNumber: 'ORD-0003',
    items: [{ name: 'Biryani', quantity: 1, price: 300 }],
    total: 300,
  };
  await printOrderReceipt(order, baseRestaurant);
  expect(PrintJob.create).toHaveBeenCalled();
});

test('printOrderReceipt runs for orders with no dataOrigin (legacy rows)', async () => {
  const order = {
    _id: 'o4',
    orderNumber: 'ORD-0004',
    items: [{ name: 'Dal Tadka', quantity: 1, price: 120 }],
    total: 120,
  };
  await printOrderReceipt(order, baseRestaurant);
  expect(PrintJob.create).toHaveBeenCalled();
});

// ─── Parametrised over all 5 imported dataOrigin.kind values ─────────────────

const IMPORTED_KINDS = ['petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365'];

for (const kind of IMPORTED_KINDS) {
  test(`printOrderReceipt skips for dataOrigin.kind = '${kind}'`, async () => {
    vi.clearAllMocks();
    const order = {
      _id: `skip-${kind}`,
      dataOrigin: { kind },
      orderNumber: `ORD-SKIP-${kind}`,
      items: [{ name: 'X', quantity: 1, price: 10 }],
      total: 10,
    };
    await printOrderReceipt(order, baseRestaurant);
    expect(PrintJob.create).not.toHaveBeenCalled();
  });
}

test('printOrderReceipt with dataOrigin.kind = "native" (explicit) → NOT skipped', async () => {
  vi.clearAllMocks();
  const order = { _id: 'native-e', dataOrigin: { kind: 'native' }, orderNumber: 'ORD-NAT', items: [{ name: 'X', quantity: 1, price: 10 }], total: 10 };
  await printOrderReceipt(order, baseRestaurant);
  expect(PrintJob.create).toHaveBeenCalled();
});

test('printOrderReceipt with dataOrigin undefined (legacy data) → NOT skipped', async () => {
  vi.clearAllMocks();
  const order = { _id: 'legacy-e', orderNumber: 'ORD-LEG', items: [{ name: 'X', quantity: 1, price: 10 }], total: 10 };
  await printOrderReceipt(order, baseRestaurant);
  expect(PrintJob.create).toHaveBeenCalled();
});
