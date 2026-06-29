import { create } from 'zustand';

const computeUnread = (items) => items.filter((i) => i.status === 'unread').length;

export const useNotificationStore = create((set) => ({
  items: [],
  settings: null,
  unreadCount: 0,

  hydrate(list) {
    set({ items: list, unreadCount: computeUnread(list) });
  },

  addOne(notif) {
    set((state) => {
      if (state.items.some((i) => i._id === notif._id)) return {};
      const items = [notif, ...state.items];
      return { items, unreadCount: computeUnread(items) };
    });
  },

  applyUpdate({ id, type, refId, status, all }) {
    set((state) => {
      let items;
      if (all) {
        // Only transition unread items — leave resolved untouched (mirrors server markAllRead)
        items = state.items.map((i) => (i.status === 'unread' ? { ...i, status } : i));
      } else if (id) {
        items = state.items.map((i) => (i._id === id ? { ...i, status } : i));
      } else if (type && refId) {
        items = state.items.map((i) =>
          i.type === type && i.refId === refId ? { ...i, status } : i
        );
      } else {
        return {};
      }
      return { items, unreadCount: computeUnread(items) };
    });
  },

  markReadLocal(id) {
    set((state) => {
      const items = state.items.map((i) => (i._id === id ? { ...i, status: 'read' } : i));
      return { items, unreadCount: computeUnread(items) };
    });
  },

  markAllReadLocal() {
    set((state) => {
      // Only flip unread → read; leave resolved items untouched
      const items = state.items.map((i) => (i.status === 'unread' ? { ...i, status: 'read' } : i));
      return { items, unreadCount: 0 };
    });
  },

  setSettings(s) {
    set({ settings: s });
  },
}));
