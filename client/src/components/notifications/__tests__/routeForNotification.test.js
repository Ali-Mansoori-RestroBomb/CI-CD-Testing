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
    expect(routeForNotification({ refType: 'ingredient' })).toBe('/inventory');
  });

  it('falls back by type when refType is absent (e.g. legacy notifications)', () => {
    expect(routeForNotification({ type: 'low_stock' })).toBe('/inventory');
    expect(routeForNotification({ type: 'expiring_stock' })).toBe('/inventory');
    expect(routeForNotification({ type: 'pwa_order', refId: 'o2' })).toBe('/orders?focus=o2');
    expect(routeForNotification({ type: 'order_punched' })).toBe('/orders');
    expect(routeForNotification({ type: 'bill_asked' })).toBe('/table-map');
    expect(routeForNotification({ type: 'waiter_call' })).toBe('/table-map');
  });

  it('returns null when nothing maps', () => {
    expect(routeForNotification({ type: 'unknown' })).toBeNull();
    expect(routeForNotification(null)).toBeNull();
  });
});
