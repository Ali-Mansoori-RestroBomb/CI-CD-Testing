import { describe, it, expect, beforeEach } from 'vitest';
import { useNotificationStore } from '../notificationStore.js';

const notifA = { _id: 'a1', type: 'order_new', refId: 'ord1', status: 'unread' };
const notifB = { _id: 'b2', type: 'order_ready', refId: 'ord2', status: 'read' };
const notifC = { _id: 'c3', type: 'order_new', refId: 'ord3', status: 'unread' };
const notifD = { _id: 'd4', type: 'low_stock', refId: 'ing1', status: 'resolved' };

describe('notificationStore', () => {
  beforeEach(() => {
    useNotificationStore.setState({ items: [], settings: null, unreadCount: 0 });
  });

  it('hydrate sets items and computes unreadCount', () => {
    useNotificationStore.getState().hydrate([notifA, notifB]);
    const state = useNotificationStore.getState();
    expect(state.items).toHaveLength(2);
    expect(state.unreadCount).toBe(1);
  });

  it('addOne prepends and bumps unreadCount', () => {
    useNotificationStore.getState().hydrate([notifB]);
    useNotificationStore.getState().addOne(notifA);
    const state = useNotificationStore.getState();
    expect(state.items[0]._id).toBe('a1');
    expect(state.items).toHaveLength(2);
    expect(state.unreadCount).toBe(1);
  });

  it('addOne ignores a duplicate _id', () => {
    useNotificationStore.getState().hydrate([notifA]);
    useNotificationStore.getState().addOne(notifA);
    const state = useNotificationStore.getState();
    expect(state.items).toHaveLength(1);
    expect(state.unreadCount).toBe(1);
  });

  it('applyUpdate by id sets status and decrements unread', () => {
    useNotificationStore.getState().hydrate([notifA, notifB]);
    useNotificationStore.getState().applyUpdate({ id: 'a1', status: 'read' });
    const state = useNotificationStore.getState();
    expect(state.items.find((i) => i._id === 'a1').status).toBe('read');
    expect(state.unreadCount).toBe(0);
  });

  it('applyUpdate all:true sets every item to status and zeroes unread', () => {
    useNotificationStore.getState().hydrate([notifA, notifC]);
    useNotificationStore.getState().applyUpdate({ status: 'read', all: true });
    const state = useNotificationStore.getState();
    expect(state.unreadCount).toBe(0);
    expect(state.items.every((i) => i.status === 'read')).toBe(true);
  });

  it('applyUpdate by type+refId flags matching item resolved', () => {
    useNotificationStore.getState().hydrate([notifA, notifB]);
    useNotificationStore.getState().applyUpdate({ type: 'order_new', refId: 'ord1', status: 'resolved' });
    const state = useNotificationStore.getState();
    expect(state.items.find((i) => i._id === 'a1').status).toBe('resolved');
    expect(state.items.find((i) => i._id === 'b2').status).toBe('read');
  });

  it('applyUpdate all:true does NOT change resolved items', () => {
    useNotificationStore.getState().hydrate([notifA, notifC, notifD]);
    useNotificationStore.getState().applyUpdate({ status: 'read', all: true });
    const state = useNotificationStore.getState();
    // unread items become read
    expect(state.items.find((i) => i._id === 'a1').status).toBe('read');
    expect(state.items.find((i) => i._id === 'c3').status).toBe('read');
    // resolved item stays resolved
    expect(state.items.find((i) => i._id === 'd4').status).toBe('resolved');
    expect(state.unreadCount).toBe(0);
  });

  it('markAllReadLocal leaves resolved items untouched', () => {
    // Mix: one unread, one read, one resolved
    useNotificationStore.getState().hydrate([notifA, notifB, notifD]);
    useNotificationStore.getState().markAllReadLocal();
    const state = useNotificationStore.getState();
    expect(state.items.find((i) => i._id === 'a1').status).toBe('read');
    expect(state.items.find((i) => i._id === 'b2').status).toBe('read');
    expect(state.items.find((i) => i._id === 'd4').status).toBe('resolved');
    expect(state.unreadCount).toBe(0);
  });
});
