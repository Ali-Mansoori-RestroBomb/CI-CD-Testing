/**
 * routeForNotification — resolves where a clicked notification navigates.
 * Prefers stored deepLink, then refType/refId, then the notification type.
 */
import { describe, it, expect } from 'vitest';
import { routeForNotification } from '../NotificationPanel.jsx';

describe('routeForNotification', () => {
  it('prefers an explicit deepLink', () => {
    expect(routeForNotification({ deepLink: '/orders?focus=abc', refType: 'order' })).toBe(
      '/orders?focus=abc',
    );
  });

  it('falls back by refType when deepLink is missing', () => {
    expect(routeForNotification({ refType: 'order', refId: 'o1' })).toBe('/orders?focus=o1');
    expect(routeForNotification({ refType: 'order' })).toBe('/orders');
    expect(routeForNotification({ refType: 'session' })).toBe('/table-map');
    expect(routeForNotification({ refType: 'table' })).toBe('/table-map');
    expect(routeForNotification({ refType: 'ingredient' })).toBe('/inventory/restock');
  });

  it('falls back by type when refType is absent (e.g. legacy notifications)', () => {
    expect(routeForNotification({ type: 'low_stock' })).toBe('/inventory/restock');
    expect(routeForNotification({ type: 'expiring_stock' })).toBe('/inventory/restock');
    expect(routeForNotification({ type: 'pwa_order', refId: 'o2' })).toBe('/orders?focus=o2');
    expect(routeForNotification({ type: 'order_punched' })).toBe('/orders');
    // Without spotMapOrdering flag (or no opts) → full-service restaurants keep '/table-map'
    expect(routeForNotification({ type: 'bill_asked' })).toBe('/table-map');
    expect(routeForNotification({ type: 'waiter_call' })).toBe('/table-map');
    expect(routeForNotification({ type: 'bill_asked' }, { spotMapOrdering: false })).toBe('/table-map');
    expect(routeForNotification({ type: 'waiter_call' }, { spotMapOrdering: false })).toBe('/table-map');
  });

  it('routes bill_asked / waiter_call to /qsr-pos?highlight=N when spotMapOrdering is true', () => {
    expect(
      routeForNotification({ type: 'bill_asked', meta: { tableNumber: 5 } }, { spotMapOrdering: true }),
    ).toBe('/qsr-pos?highlight=5');
    expect(
      routeForNotification({ type: 'waiter_call', meta: { tableNumber: 12 } }, { spotMapOrdering: true }),
    ).toBe('/qsr-pos?highlight=12');
  });

  it('routes to /qsr-pos (no highlight param) when spotMapOrdering and no tableNumber', () => {
    expect(routeForNotification({ type: 'bill_asked' }, { spotMapOrdering: true })).toBe('/qsr-pos');
    expect(routeForNotification({ type: 'waiter_call', meta: {} }, { spotMapOrdering: true })).toBe('/qsr-pos');
  });

  it('routes spot ORDER notifications to /qsr-pos?highlight=N on spot-map cafes', () => {
    // A counter/spot order on a spot-map cafe → spot map + highlight, NOT /orders
    expect(
      routeForNotification(
        { type: 'pwa_order', refId: 'o9', deepLink: '/orders?focus=o9', meta: { tableNumber: 8 } },
        { spotMapOrdering: true },
      ),
    ).toBe('/qsr-pos?highlight=8');
    expect(
      routeForNotification(
        { type: 'order_punched', refId: 'o9', deepLink: '/orders?focus=o9', meta: { tableNumber: 3 } },
        { spotMapOrdering: true },
      ),
    ).toBe('/qsr-pos?highlight=3');
  });

  it('a spot-less order (e.g. delivery) on a spot-map cafe still goes to the orders list', () => {
    expect(
      routeForNotification(
        { type: 'pwa_order', refId: 'o9', deepLink: '/orders?focus=o9', meta: { orderNumber: 'ORD-1' } },
        { spotMapOrdering: true },
      ),
    ).toBe('/orders?focus=o9');
  });

  it('order notifications keep /orders?focus on non-spot-map restaurants', () => {
    expect(
      routeForNotification(
        { type: 'pwa_order', refId: 'o9', deepLink: '/orders?focus=o9', meta: { tableNumber: 8 } },
        { spotMapOrdering: false },
      ),
    ).toBe('/orders?focus=o9');
  });

  it('bill/waiter type check fires before deepLink (flag governs even for stored notifications)', () => {
    // Even when a stored deepLink says '/table-map', the flag routes to /qsr-pos
    expect(
      routeForNotification(
        { type: 'bill_asked', deepLink: '/table-map', meta: { tableNumber: 3 } },
        { spotMapOrdering: true },
      ),
    ).toBe('/qsr-pos?highlight=3');
    // Without the flag, even if deepLink says '/qsr-pos', bill_asked falls back to '/table-map'
    expect(
      routeForNotification(
        { type: 'bill_asked', deepLink: '/qsr-pos', meta: { tableNumber: 3 } },
        { spotMapOrdering: false },
      ),
    ).toBe('/table-map');
  });

  it('returns null when nothing maps', () => {
    expect(routeForNotification({ type: 'unknown' })).toBeNull();
    expect(routeForNotification(null)).toBeNull();
  });
});
