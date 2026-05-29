import { test, expect } from 'vitest';
import { normalise } from '../normaliser.service.js';

test('normalise wires detector mapper + tags records with dataOrigin', () => {
  const detector = {
    meta: { name: 'petpooja', version: '1.0.0' },
    mapOrders: (rows) => rows.map((r) => ({ externalOrderId: r.id, total: r.t, placedAt: new Date(r.d), items: [] })),
  };
  const out = normalise({
    detector,
    entityType: 'orders',
    rows: [{ id: 'PJ-1', t: 100, d: '2026-05-01' }],
    restaurantId: 'rest_1',
    importId: 'imp_1',
  });
  expect(out[0]).toMatchObject({
    externalOrderId: 'PJ-1',
    total: 100,
    restaurantId: 'rest_1',
    dataOrigin: { kind: 'petpooja', importId: 'imp_1' },
  });
});

test('normalise falls back to manual mapping when provided', () => {
  const out = normalise({
    detector: { meta: { name: 'other', version: '0.0.0' } },
    entityType: 'orders',
    rows: [{ A: 'X-1', B: '2026-05-01', C: '99' }],
    restaurantId: 'rest_1',
    importId: 'imp_1',
    mapping: { A: 'order_id', B: 'placed_at', C: 'total' },
  });
  expect(out[0]).toMatchObject({ externalOrderId: 'X-1', total: 99 });
  expect(out[0].dataOrigin.kind).toBe('other');
});
